# SysWatch

<p align="center">
  <img src="static/favicon.svg" width="112" height="112" alt="SysWatch icon">
</p>

<p align="center">
  A lightweight Linux historical system metrics dashboard powered by sysstat, ECharts, and Python.
</p>

<p align="center">
  <a href="README.md">English</a> | <a href="README-CN.md">中文</a>
</p>

## Overview

SysWatch records Linux system metrics over time and visualizes historical performance in a WebUI. It focuses on past state, trend analysis, and anomaly hints rather than only showing the current snapshot.

The backend reads historical data from sysstat archives under `/var/log/sysstat` through `sadf`, and serves a small static dashboard. The frontend uses ECharts for historical charts, Bootstrap Icons for controls, and supports English/Chinese plus Light/Dark themes.

## Features

- Historical CPU, memory, load, network, disk I/O, and process count charts
- Historical data from sysstat, without a custom database or sampler
- Configurable host, port, and sysstat archive directory
- Fine-grained time ranges from 5 minutes to 7 days
- Anomaly detection with highlighted chart points and an INFO panel
- English/Chinese switching
- Light/Dark mode switching
- SVG favicon and compact static frontend
- Optional sysstat tool detection for `sar`, `iostat`, `mpstat`, and `pidstat`

## Requirements

- Linux with sysstat collection enabled
- Python 3.10+
- A browser that can load ECharts and Bootstrap Icons from CDN
- `sadf` from the `sysstat` package

## Quick Start

```bash
python3 server.py
```

Open:

```text
http://127.0.0.1:8765
```

Run with explicit bind options:

```bash
python3 server.py --host 0.0.0.0 --port 9000
```

Environment variables can also be used as defaults:

```bash
HOST=0.0.0.0 PORT=9000 python3 server.py
```

Command-line arguments take precedence over environment variables.

## Configuration

| Option | Default | Description |
| --- | --- | --- |
| `--host` / `HOST` | `127.0.0.1` | HTTP bind host |
| `--port` / `PORT` | `8765` | HTTP bind port |
| `SYSSTAT_DIR` | `/var/log/sysstat` | sysstat archive directory |
| `MAX_RANGE_SECONDS` | `2592000` | Maximum query window for performance, default 30 days |
| `SYSSTAT_GAP_SECONDS` | `1800` | Gaps longer than this are treated as downtime and filled with zero points |

Example:

```bash
SYSSTAT_DIR=/var/log/sysstat MAX_RANGE_SECONDS=1209600 SYSSTAT_GAP_SECONDS=1800 python3 server.py --host 0.0.0.0 --port 9000
```

## Time Ranges

The WebUI supports:

- 5 minutes, 15 minutes, 30 minutes
- 1 hour, 3 hours, 6 hours, 12 hours, 24 hours
- 3 days, 7 days

The longest range is adjusted at runtime from sysstat archive retention and `MAX_RANGE_SECONDS`; options beyond the available window are hidden.

## Anomaly Detection

Anomaly detection combines sysstat history with the current `/proc` snapshot:

| Metric | Warning | Critical |
| --- | --- | --- |
| Historical CPU | `>= 85%` | `>= 95%` |
| Current CPU | `>= 85%` | `>= 95%` |
| Historical memory | `>= 85%` | `>= 95%` |
| Current memory | `>= 85%` | `>= 95%` |
| Historical disk busy | `>= 85%` | - |
| Historical/current load average | 1-minute load higher than CPU core count | - |
| Current filesystem usage | `>= 90%` | `>= 95%` |

Detected anomalies are shown in the INFO panel with a `Current` or `History` prefix. Historical anomalies are also highlighted on charts with red markers or threshold lines.

## API

### `GET /api/metrics`

Returns the latest stored snapshot. If no stored sample exists yet, it collects one immediately.

### `GET /api/history`

Query historical samples.

Parameters:

| Name | Default | Description |
| --- | --- | --- |
| `range` | `3600` | Lookback window in seconds |
| `limit` | `900` | Maximum returned points after downsampling |

Example:

```text
/api/history?range=3600&limit=1200
```

### `GET /api/health`

Returns a simple health status.

## Data Sources

- Historical CPU: `sadf -j ... -- -u`
- Historical memory: `sadf -j ... -- -r`
- Historical load and process count: `sadf -j ... -- -q`
- Historical network: `sadf -j ... -- -n DEV`
- Historical disk I/O: `sadf -j ... -- -d`
- Current host snapshot: `/proc`

SysWatch does not write historical metrics. Make sure sysstat collection is enabled on the host. On many distributions this is handled by the sysstat service or timer.

If sysstat has a long gap between two samples, SysWatch treats that interval as downtime or missing data and fills it with zero points. This avoids drawing fake trend lines across periods when the host was not collecting data.

## Frontend Assets

The frontend loads these CDN assets:

```html
https://cdn.jsdelivr.net/npm/bootstrap-icons@1/font/bootstrap-icons.css
https://cdn.jsdelivr.net/npm/echarts@5/dist/echarts.min.js
```

For offline deployments, download those assets into `static/` and update `static/index.html` to use local paths.

## Project Layout

```text
.
├── server.py
├── README.md
├── README-CN.md
└── static
    ├── app.js
    ├── favicon.svg
    ├── index.html
    └── styles.css
```

## Notes

SysWatch is intentionally small and local-first. It is designed for single-node observation, quick diagnostics, and lightweight historical visibility without Prometheus, Grafana, or a custom metrics database.
