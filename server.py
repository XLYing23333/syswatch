#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import os
import shutil
import socket
import subprocess
import threading
import time
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse


ROOT = Path(__file__).resolve().parent
STATIC_ROOT = ROOT / "static"
SYSSTAT_DIR = Path(os.environ.get("SYSSTAT_DIR", "/var/log/sysstat"))
MAX_RANGE_SECONDS = max(int(os.environ.get("MAX_RANGE_SECONDS", str(30 * 86400))), 3600)
SYSSTAT_GAP_SECONDS = max(int(os.environ.get("SYSSTAT_GAP_SECONDS", "1800")), 60)
CLOCK_TICKS = os.sysconf(os.sysconf_names["SC_CLK_TCK"])
PAGE_SIZE = os.sysconf("SC_PAGE_SIZE")


def read_text(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace")


def now_ms() -> int:
    return int(time.time() * 1000)


class MetricsCollector:
    def __init__(self) -> None:
        self.boot_time = self._read_boot_time()
        self.sysstat = self._detect_sysstat()
        self.lock = threading.Lock()
        self.previous_io = self._io_counters()

    def collect(self) -> dict[str, Any]:
        with self.lock:
            io = self._io_rates()
            return {
                "timestamp": now_ms(),
                "host": {
                    "name": socket.gethostname(),
                    "platform": self._platform(),
                    "uptimeSeconds": self._uptime(),
                    "load": self._load(),
                    "sysstat": self.sysstat,
                },
                "cpu": self._cpu(),
                "memory": self._memory(),
                "filesystems": self._filesystems(),
                "disks": io["disks"],
                "network": io["network"],
                "processes": self._processes(),
            }

    def _platform(self) -> str:
        release = Path("/etc/os-release")
        if release.exists():
            values: dict[str, str] = {}
            for line in read_text(release).splitlines():
                if "=" in line:
                    key, value = line.split("=", 1)
                    values[key] = value.strip('"')
            return values.get("PRETTY_NAME") or values.get("NAME") or os.uname().sysname
        return f"{os.uname().sysname} {os.uname().release}"

    def _read_boot_time(self) -> int:
        try:
            for line in read_text(Path("/proc/stat")).splitlines():
                if line.startswith("btime "):
                    return int(line.split()[1])
        except OSError:
            pass
        return int(time.time())

    def _uptime(self) -> float:
        try:
            return float(read_text(Path("/proc/uptime")).split()[0])
        except (OSError, ValueError, IndexError):
            return max(time.time() - self.boot_time, 0)

    def _load(self) -> list[float]:
        try:
            return [float(value) for value in read_text(Path("/proc/loadavg")).split()[:3]]
        except (OSError, ValueError):
            return [0.0, 0.0, 0.0]

    def _detect_sysstat(self) -> dict[str, Any]:
        tools = {name: shutil.which(name) for name in ("sadf", "sar", "iostat", "mpstat", "pidstat")}
        version = None
        sar = tools.get("sar")
        if sar:
            try:
                result = subprocess.run([sar, "-V"], check=False, capture_output=True, text=True, timeout=1.5)
                version = (result.stdout or result.stderr).strip().splitlines()[0]
            except (OSError, subprocess.SubprocessError, IndexError):
                version = None
        return {
            "available": bool(tools.get("sadf")) and SYSSTAT_DIR.exists(),
            "version": version,
            "directory": str(SYSSTAT_DIR),
            "tools": {name: bool(path) for name, path in tools.items()},
        }

    def _cpu(self) -> dict[str, Any]:
        cores = os.cpu_count() or 1
        try:
            total_a, idle_a, cores = self._cpu_totals()
            time.sleep(0.12)
            total_b, idle_b, cores = self._cpu_totals()
            delta_total = max(total_b - total_a, 1)
            delta_idle = max(idle_b - idle_a, 0)
            percent = max(0.0, min(100.0, (1 - delta_idle / delta_total) * 100))
        except (OSError, StopIteration, ValueError):
            percent = 0.0
        return {"percent": percent, "cores": cores or os.cpu_count() or 1, "frequencyMHz": self._cpu_frequency()}

    def _cpu_totals(self) -> tuple[int, int, int]:
        lines = read_text(Path("/proc/stat")).splitlines()
        total_line = next(line for line in lines if line.startswith("cpu "))
        parts = [int(value) for value in total_line.split()[1:]]
        idle = parts[3] + (parts[4] if len(parts) > 4 else 0)
        cores = sum(1 for line in lines if line.startswith("cpu") and not line.startswith("cpu "))
        return sum(parts), idle, cores

    def _cpu_frequency(self) -> float | None:
        try:
            for line in read_text(Path("/proc/cpuinfo")).splitlines():
                if line.lower().startswith("cpu mhz"):
                    return round(float(line.split(":", 1)[1].strip()), 1)
        except (OSError, ValueError, IndexError):
            return None
        return None

    def _memory(self) -> dict[str, Any]:
        values: dict[str, int] = {}
        for line in read_text(Path("/proc/meminfo")).splitlines():
            key, value = line.split(":", 1)
            values[key] = int(value.strip().split()[0]) * 1024
        total = values.get("MemTotal", 0)
        available = values.get("MemAvailable", 0)
        used = max(total - available, 0)
        swap_total = values.get("SwapTotal", 0)
        swap_free = values.get("SwapFree", 0)
        return {
            "total": total,
            "available": available,
            "used": used,
            "percent": used / total * 100 if total else 0,
            "swapTotal": swap_total,
            "swapUsed": max(swap_total - swap_free, 0),
            "swapPercent": (swap_total - swap_free) / swap_total * 100 if swap_total else 0,
        }

    def _filesystems(self) -> list[dict[str, Any]]:
        ignored = {"proc", "sysfs", "tmpfs", "devtmpfs", "devpts", "securityfs", "cgroup", "cgroup2", "pstore", "bpf", "tracefs", "debugfs", "configfs", "fusectl", "mqueue", "hugetlbfs"}
        mounts: list[dict[str, Any]] = []
        seen: set[str] = set()
        try:
            lines = read_text(Path("/proc/mounts")).splitlines()
        except OSError:
            return mounts
        for line in lines:
            parts = line.split()
            if len(parts) < 3 or parts[2] in ignored:
                continue
            device, mount, fstype = parts[:3]
            if mount.startswith("/snap/") or mount.startswith("/run/snapd/") or fstype == "squashfs":
                continue
            if mount in seen:
                continue
            seen.add(mount)
            try:
                usage = shutil.disk_usage(mount)
            except OSError:
                continue
            mounts.append({"device": device, "mount": mount, "type": fstype, "total": usage.total, "used": usage.used, "free": usage.free, "percent": usage.used / usage.total * 100 if usage.total else 0})
        return sorted(mounts, key=lambda item: item["mount"])[:12]

    def _io_counters(self) -> dict[str, Any]:
        return {"at": time.monotonic(), "network": self._network_counters(), "disks": self._disk_counters()}

    def _io_rates(self) -> dict[str, list[dict[str, Any]]]:
        current = self._io_counters()
        elapsed = max(current["at"] - self.previous_io["at"], 0.001)
        old = self.previous_io
        self.previous_io = current

        network = []
        for name, sample in current["network"].items():
            previous = old["network"].get(name, sample)
            network.append(
                {
                    "name": name,
                    "rxBytesPerSecond": max(sample["rx"] - previous["rx"], 0) / elapsed,
                    "txBytesPerSecond": max(sample["tx"] - previous["tx"], 0) / elapsed,
                    "rxTotal": sample["rx"],
                    "txTotal": sample["tx"],
                }
            )

        disks = []
        for name, sample in current["disks"].items():
            previous = old["disks"].get(name, sample)
            disks.append(
                {
                    "name": name,
                    "readBytesPerSecond": max(sample["read"] - previous["read"], 0) / elapsed,
                    "writeBytesPerSecond": max(sample["write"] - previous["write"], 0) / elapsed,
                    "busyPercent": min(max(sample["busyMs"] - previous["busyMs"], 0) / (elapsed * 10), 100),
                }
            )

        return {
            "network": sorted(network, key=lambda item: item["rxBytesPerSecond"] + item["txBytesPerSecond"], reverse=True),
            "disks": sorted(disks, key=lambda item: item["readBytesPerSecond"] + item["writeBytesPerSecond"], reverse=True)[:8],
        }

    def _network_counters(self) -> dict[str, dict[str, int]]:
        counters: dict[str, dict[str, int]] = {}
        try:
            lines = read_text(Path("/proc/net/dev")).splitlines()[2:]
        except OSError:
            return counters
        for line in lines:
            iface, values = line.split(":", 1)
            iface = iface.strip()
            if iface == "lo":
                continue
            parts = values.split()
            counters[iface] = {"rx": int(parts[0]), "tx": int(parts[8])}
        return counters

    def _disk_counters(self) -> dict[str, dict[str, int]]:
        counters: dict[str, dict[str, int]] = {}
        try:
            lines = read_text(Path("/proc/diskstats")).splitlines()
        except OSError:
            return counters
        for line in lines:
            parts = line.split()
            if len(parts) < 14:
                continue
            name = parts[2]
            if name.startswith(("loop", "ram")):
                continue
            counters[name] = {"read": int(parts[5]) * 512, "write": int(parts[9]) * 512, "busyMs": int(parts[12])}
        return counters

    def _processes(self) -> dict[str, Any]:
        total = running = sleeping = 0
        try:
            entries = list(Path("/proc").iterdir())
        except OSError:
            entries = []
        for entry in entries:
            if not entry.name.isdigit():
                continue
            try:
                stat = read_text(entry / "stat")
            except OSError:
                continue
            state = stat[stat.rfind(")") + 2 :].split()[0]
            total += 1
            running += 1 if state == "R" else 0
            sleeping += 1 if state in {"S", "I"} else 0
        return {"total": total, "running": running, "sleeping": sleeping, "top": []}


class SysstatHistory:
    def __init__(self) -> None:
        self.sadf = shutil.which("sadf")

    def history(self, range_seconds: int, limit: int) -> dict[str, Any]:
        latest = collector.collect()
        points = self._points(range_seconds)
        selected = self._downsample(points, limit)
        return {
            "rangeSeconds": range_seconds,
            "retentionSeconds": self._retention_seconds(),
            "maxRangeSeconds": self.max_range_seconds(),
            "sampleIntervalSeconds": self._sample_interval(selected),
            "gapZeroSeconds": SYSSTAT_GAP_SECONDS,
            "source": "sysstat",
            "sysstatDirectory": str(SYSSTAT_DIR),
            "totalSamples": len(points),
            "firstTimestamp": points[0]["ts"] if points else None,
            "lastTimestamp": points[-1]["ts"] if points else None,
            "points": selected,
            "latest": latest,
            "stats": self._stats(selected),
        }

    def _points(self, range_seconds: int) -> list[dict[str, Any]]:
        if not self.sadf or not SYSSTAT_DIR.exists():
            return []
        since = now_ms() - range_seconds * 1000
        merged: dict[int, dict[str, Any]] = {}
        files = self._candidate_files(since)
        self._merge_cpu(merged, files)
        self._merge_memory(merged, files)
        self._merge_swap(merged, files)
        self._merge_load(merged, files)
        self._merge_network(merged, files)
        self._merge_disk(merged, files)
        points = sorted((point for point in merged.values() if point["ts"] >= since), key=lambda point: point["ts"])
        return self._zero_gaps(points)

    def _candidate_files(self, since_ms: int) -> list[Path]:
        files = []
        for path in sorted(SYSSTAT_DIR.glob("sa[0-9][0-9]")):
            try:
                if int(path.stat().st_mtime * 1000) >= since_ms - 86400 * 1000:
                    files.append(path)
            except OSError:
                continue
        return files or sorted(SYSSTAT_DIR.glob("sa[0-9][0-9]"))

    def _sadf(self, files: list[Path], metric_args: list[str]) -> list[dict[str, Any]]:
        stats: list[dict[str, Any]] = []
        for path in files:
            try:
                result = subprocess.run([self.sadf, "-j", str(path), "--", *metric_args], check=False, capture_output=True, text=True, timeout=8)
                if result.returncode != 0 or not result.stdout.strip():
                    continue
                payload = json.loads(result.stdout)
                for host in payload.get("sysstat", {}).get("hosts", []):
                    stats.extend(host.get("statistics", []))
            except (OSError, subprocess.SubprocessError, json.JSONDecodeError):
                continue
        return stats

    def _ts(self, stat: dict[str, Any]) -> int | None:
        stamp = stat.get("timestamp", {})
        try:
            dt = datetime.fromisoformat(f"{stamp['date']}T{stamp['time']}+00:00")
            return int(dt.timestamp() * 1000)
        except (KeyError, ValueError, TypeError):
            return None

    def _point(self, merged: dict[int, dict[str, Any]], ts: int) -> dict[str, Any]:
        return merged.setdefault(ts, {"ts": ts, "cpu": 0.0, "memory": 0.0, "swap": 0.0, "load1": 0.0, "load5": 0.0, "load15": 0.0, "rx": 0.0, "tx": 0.0, "diskRead": 0.0, "diskWrite": 0.0, "diskBusy": 0.0, "processTotal": 0, "processRunning": 0})

    def _zero_point(self, ts: int) -> dict[str, Any]:
        point = self._point({}, ts)
        point["synthetic"] = "gap"
        return point

    def _zero_gaps(self, points: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if len(points) < 2:
            return points
        filled = [points[0]]
        threshold_ms = SYSSTAT_GAP_SECONDS * 1000
        for point in points[1:]:
            previous = filled[-1]
            gap = point["ts"] - previous["ts"]
            if gap > threshold_ms:
                filled.append(self._zero_point(previous["ts"] + 1000))
                filled.append(self._zero_point(point["ts"] - 1000))
            filled.append(point)
        return filled

    def _merge_cpu(self, merged: dict[int, dict[str, Any]], files: list[Path]) -> None:
        for stat in self._sadf(files, ["-u"]):
            ts = self._ts(stat)
            if ts is None:
                continue
            cpu = next((item for item in stat.get("cpu-load", []) if item.get("cpu") == "all"), None)
            if cpu:
                self._point(merged, ts)["cpu"] = max(0.0, 100.0 - float(cpu.get("idle", 100.0)))

    def _merge_memory(self, merged: dict[int, dict[str, Any]], files: list[Path]) -> None:
        for stat in self._sadf(files, ["-r"]):
            ts = self._ts(stat)
            memory = stat.get("memory")
            if ts is not None and memory:
                point = self._point(merged, ts)
                point["memory"] = float(memory.get("memused-percent", 0.0))

    def _merge_swap(self, merged: dict[int, dict[str, Any]], files: list[Path]) -> None:
        for stat in self._sadf(files, ["-S"]):
            ts = self._ts(stat)
            memory = stat.get("memory")
            if ts is not None and memory:
                self._point(merged, ts)["swap"] = min(float(memory.get("swpused-percent", 0.0)), 100.0)

    def _merge_load(self, merged: dict[int, dict[str, Any]], files: list[Path]) -> None:
        for stat in self._sadf(files, ["-q"]):
            ts = self._ts(stat)
            queue = stat.get("queue")
            if ts is not None and queue:
                point = self._point(merged, ts)
                point["load1"] = float(queue.get("ldavg-1", 0.0))
                point["load5"] = float(queue.get("ldavg-5", 0.0))
                point["load15"] = float(queue.get("ldavg-15", 0.0))
                point["processTotal"] = int(queue.get("plist-sz", 0))
                point["processRunning"] = int(queue.get("runq-sz", 0))

    def _merge_network(self, merged: dict[int, dict[str, Any]], files: list[Path]) -> None:
        for stat in self._sadf(files, ["-n", "DEV"]):
            ts = self._ts(stat)
            devices = stat.get("network", {}).get("net-dev", [])
            if ts is None:
                continue
            point = self._point(merged, ts)
            point["rx"] = sum(float(item.get("rxkB", 0.0)) * 1024 for item in devices if item.get("iface") != "lo")
            point["tx"] = sum(float(item.get("txkB", 0.0)) * 1024 for item in devices if item.get("iface") != "lo")

    def _merge_disk(self, merged: dict[int, dict[str, Any]], files: list[Path]) -> None:
        for stat in self._sadf(files, ["-d"]):
            ts = self._ts(stat)
            disks = [item for item in stat.get("disk", []) if not str(item.get("disk-device", "")).startswith(("loop", "ram"))]
            if ts is None:
                continue
            point = self._point(merged, ts)
            point["diskRead"] = sum(float(item.get("rkB", 0.0)) * 1024 for item in disks)
            point["diskWrite"] = sum(float(item.get("wkB", 0.0)) * 1024 for item in disks)
            point["diskBusy"] = max((float(item.get("util-percent", 0.0)) for item in disks), default=0.0)

    def _downsample(self, points: list[dict[str, Any]], limit: int) -> list[dict[str, Any]]:
        if len(points) <= limit:
            return points
        step = len(points) / limit
        return [points[min(int(index * step), len(points) - 1)] for index in range(limit)]

    def _stats(self, points: list[dict[str, Any]]) -> dict[str, Any]:
        def summary(name: str) -> dict[str, float]:
            values = [float(point[name]) for point in points]
            if not values:
                return {"min": 0.0, "avg": 0.0, "max": 0.0}
            return {"min": min(values), "avg": sum(values) / len(values), "max": max(values)}
        return {name: summary(name) for name in ("cpu", "memory", "load1", "rx", "tx", "diskRead", "diskWrite")}

    def _retention_seconds(self) -> int:
        files = list(SYSSTAT_DIR.glob("sa[0-9][0-9]")) if SYSSTAT_DIR.exists() else []
        if not files:
            return 0
        mtimes = [path.stat().st_mtime for path in files]
        return int(max(mtimes) - min(mtimes)) + 86400

    def max_range_seconds(self) -> int:
        retention = self._retention_seconds()
        if retention <= 0:
            return 3600
        return max(3600, min(retention, MAX_RANGE_SECONDS))

    def _sample_interval(self, points: list[dict[str, Any]]) -> int:
        if len(points) < 2:
            return 0
        deltas = [(points[index]["ts"] - points[index - 1]["ts"]) // 1000 for index in range(1, min(len(points), 8))]
        return int(sum(deltas) / len(deltas)) if deltas else 0


collector = MetricsCollector()
history = SysstatHistory()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, directory=str(STATIC_ROOT), **kwargs)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        if path == "/api/metrics":
            self._json(collector.collect())
            return
        if path == "/api/history":
            query = parse_qs(parsed.query)
            range_seconds = self._positive_int(query.get("range", ["3600"])[0], 3600, 60, history.max_range_seconds())
            limit = self._positive_int(query.get("limit", ["900"])[0], 900, 50, 5000)
            self._json(history.history(range_seconds, limit))
            return
        if path == "/api/health":
            self._json({"ok": True, "timestamp": now_ms(), "source": "sysstat"})
            return
        super().do_GET()

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _json(self, payload: dict[str, Any]) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _positive_int(self, value: str, default: int, low: int, high: int) -> int:
        try:
            number = int(value)
        except ValueError:
            number = default
        return max(low, min(number, high))


def main() -> None:
    parser = argparse.ArgumentParser(description="SysWatch sysstat historical metrics WebUI")
    parser.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"), help="HTTP bind host")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8765")), help="HTTP bind port")
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"syswatch serving on http://{args.host}:{args.port}", flush=True)
    print(f"history source: sysstat ({SYSSTAT_DIR})", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
