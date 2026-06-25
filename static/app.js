const $ = (id) => document.getElementById(id);

const state = {
  timer: null,
  charts: {},
  lang: localStorage.getItem("syswatch.lang") || "zh",
  theme: localStorage.getItem("syswatch.theme") || "dark",
};

const palette = {
  green: "#55d68b",
  cyan: "#59c7e8",
  yellow: "#e5c45c",
  red: "#ee6d6d",
  purple: "#b994ff",
  text: "#eef3f0",
  muted: "#96a19b",
  line: "#333b42",
};

const i18n = {
  zh: {
    title: "历史状态记录",
    loading: "正在读取采样记录...",
    range: "范围",
    refresh: "刷新",
    cpuAvgPeak: "CPU 平均 / 峰值",
    memAvgPeak: "内存平均 / 峰值",
    netPeak: "网络总吞吐峰值",
    samples: "采样点",
    cpuMemTrend: "CPU 与内存趋势",
    loadTrend: "系统负载",
    networkHistory: "网络历史",
    processCount: "进程数量",
    diskHistory: "磁盘 I/O 历史",
    latestSnapshot: "最新快照",
    memory: "内存",
    diskBusy: "磁盘忙碌",
    runningProcesses: "运行进程",
    online: "在线",
    offline: "离线",
    available: "可用",
    unavailable: "未安装",
    noAlerts: "暂无异常性能数据。",
    alertTitle: "性能提醒",
    infoTitle: "INFO",
    currentState: "当前",
    historyState: "历史",
    realtimeState: "实时",
    retain: "保留",
    sampleEvery: "每",
    sampling: "采样",
    noHistory: "暂无历史数据",
    historyFailed: "读取历史失败",
    langButton: "EN",
    themeLight: "Light",
    themeDark: "Dark",
    days: "天",
    hours: "小时",
    minutes: "分钟",
  },
  en: {
    title: "Historical Metrics",
    loading: "Loading historical samples...",
    range: "Range",
    refresh: "Refresh",
    cpuAvgPeak: "CPU Avg / Peak",
    memAvgPeak: "Memory Avg / Peak",
    netPeak: "Network Peak",
    samples: "Samples",
    cpuMemTrend: "CPU & Memory Trend",
    loadTrend: "System Load",
    networkHistory: "Network History",
    processCount: "Process Count",
    diskHistory: "Disk I/O History",
    latestSnapshot: "Latest Snapshot",
    memory: "Memory",
    diskBusy: "Disk Busy",
    runningProcesses: "Running Processes",
    online: "Online",
    offline: "Offline",
    available: "Available",
    unavailable: "Missing",
    noAlerts: "No anomalous performance data detected.",
    alertTitle: "Performance Notice",
    infoTitle: "INFO",
    currentState: "Current",
    historyState: "History",
    realtimeState: "Realtime",
    retain: "Retention",
    sampleEvery: "every",
    sampling: "sampling",
    noHistory: "No history yet",
    historyFailed: "Failed to load history",
    langButton: "中文",
    themeLight: "Light",
    themeDark: "Dark",
    days: "days",
    hours: "hours",
    minutes: "minutes",
  },
};

function t(key) {
  return i18n[state.lang][key] || i18n.zh[key] || key;
}

function bytes(value) {
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let size = Math.max(Number(value) || 0, 0);
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size >= 10 || unit === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[unit]}`;
}

function rate(value) {
  return `${bytes(value)}/s`;
}

function pct(value, digits = 0) {
  return `${Number(value || 0).toFixed(digits)}%`;
}

function timeLabel(value) {
  return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function dateTime(value) {
  return new Date(value).toLocaleString();
}

function duration(seconds) {
  if (seconds >= 86400) return `${Math.round(seconds / 86400)} ${t("days")}`;
  if (seconds >= 3600) return `${Math.round(seconds / 3600)} ${t("hours")}`;
  return `${Math.round(seconds / 60)} ${t("minutes")}`;
}

function syncLanguage() {
  document.documentElement.lang = state.lang === "zh" ? "zh-CN" : "en";
  document.querySelectorAll("[data-i18n]").forEach((node) => {
    node.textContent = t(node.dataset.i18n);
  });
  document.querySelectorAll("option[data-zh][data-en]").forEach((node) => {
    node.textContent = node.dataset[state.lang];
  });
  $("hostName").textContent = t("title");
  $("hostMeta").textContent = t("loading");
  $("langText").textContent = t("langButton");
  $("connection").textContent = $("connection").classList.contains("online") ? t("online") : t("offline");
}

function syncRangeOptions(maxSeconds) {
  const select = $("rangeSelect");
  const maxRange = Math.max(Number(maxSeconds) || 3600, 3600);

  select.querySelectorAll("option").forEach((option) => {
    const value = Number(option.value);
    option.hidden = value > maxRange;
    option.disabled = value > maxRange;
  });

  if (Number(select.value) > maxRange) {
    const fallback = [...select.querySelectorAll("option:not([hidden])")].at(-1);
    if (fallback) select.value = fallback.value;
  }
}

function syncTheme() {
  document.body.dataset.theme = state.theme;
  $("themeText").textContent = state.theme === "dark" ? t("themeLight") : t("themeDark");
  $("themeIcon").className = state.theme === "dark" ? "bi bi-sun" : "bi bi-moon";
  const next = getComputedStyle(document.body);
  palette.text = next.getPropertyValue("--text").trim();
  palette.muted = next.getPropertyValue("--muted").trim();
  palette.line = next.getPropertyValue("--line").trim();
}

function baseChart(options = {}) {
  const compact = Boolean(options.compact);
  return {
    backgroundColor: "transparent",
    animationDuration: 250,
    textStyle: { color: palette.text, fontFamily: "Inter, system-ui, sans-serif" },
    tooltip: {
      trigger: "axis",
      backgroundColor: "#1b2025",
      borderColor: palette.line,
      textStyle: { color: palette.text },
      axisPointer: { lineStyle: { color: palette.muted } },
    },
    legend: {
      top: 0,
      right: 0,
      textStyle: { color: palette.muted },
    },
    grid: { top: 42, right: 18, bottom: compact ? 18 : 34, left: 48 },
    xAxis: {
      type: "time",
      axisLabel: { color: palette.muted, formatter: timeLabel },
      axisLine: { lineStyle: { color: palette.line } },
      axisTick: { show: false },
      splitLine: { show: false },
    },
    yAxis: {
      type: "value",
      axisLabel: { color: palette.muted },
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { lineStyle: { color: palette.line } },
    },
    dataZoom: [
      { type: "inside", throttle: 60 },
      ...(compact ? [] : [{ type: "slider", height: 18, bottom: 4, borderColor: palette.line, textStyle: { color: palette.muted } }]),
    ],
  };
}

function series(name, data, color, extra = {}) {
  return {
    name,
    type: "line",
    showSymbol: false,
    smooth: true,
    lineStyle: { width: 2, color },
    itemStyle: { color },
    emphasis: { focus: "series" },
    data,
    ...extra,
  };
}

function anomalyPoints(points, metric, threshold, label) {
  return points
    .filter((point) => point[metric] >= threshold)
    .map((point) => ({
      name: label,
      value: point[metric],
      coord: [point.ts, point[metric]],
      itemStyle: { color: palette.red },
    }));
}

function detectAnomalies(data) {
  const points = data.points;
  const latest = data.latest;
  const anomalies = [];
  const push = (level, source, metric, message, count = 1) => anomalies.push({ level, source, metric, message, count });

  const countAbove = (name, threshold) => points.filter((point) => point[name] >= threshold).length;
  const cpuHigh = countAbove("cpu", 85);
  const cpuCritical = countAbove("cpu", 95);
  const memHigh = countAbove("memory", 85);
  const memCritical = countAbove("memory", 95);
  const diskBusyHigh = countAbove("diskBusy", 85);
  const loadHigh = latest ? points.filter((point) => point.load1 >= latest.cpu.cores).length : 0;

  if (latest) {
    if (latest.cpu.percent >= 95) push("critical", t("currentState"), "CPU", state.lang === "zh" ? `当前 CPU 为 ${pct(latest.cpu.percent, 1)}，已经超过严重阈值。` : `Current CPU is ${pct(latest.cpu.percent, 1)}, above the critical threshold.`);
    else if (latest.cpu.percent >= 85) push("warning", t("currentState"), "CPU", state.lang === "zh" ? `当前 CPU 为 ${pct(latest.cpu.percent, 1)}，处于高负载状态。` : `Current CPU is ${pct(latest.cpu.percent, 1)}, indicating high load.`);

    if (latest.memory.percent >= 95) push("critical", t("currentState"), t("memory"), state.lang === "zh" ? `当前内存使用率为 ${pct(latest.memory.percent, 1)}，存在 OOM 或换页风险。` : `Current memory usage is ${pct(latest.memory.percent, 1)}; OOM or paging pressure is possible.`);
    else if (latest.memory.percent >= 85) push("warning", t("currentState"), t("memory"), state.lang === "zh" ? `当前内存使用率为 ${pct(latest.memory.percent, 1)}，建议关注常驻进程。` : `Current memory usage is ${pct(latest.memory.percent, 1)}; inspect resident processes.`);

    if (latest.host.load[0] >= latest.cpu.cores) push("warning", t("currentState"), t("loadTrend"), state.lang === "zh" ? `当前 1 分钟负载 ${latest.host.load[0].toFixed(2)} 高于 CPU 核心数 ${latest.cpu.cores}。` : `Current 1-minute load ${latest.host.load[0].toFixed(2)} exceeds ${latest.cpu.cores} CPU cores.`);

    const hotFs = latest.filesystems
      .filter((item) => item.percent >= 90)
      .filter((item) => !item.mount.startsWith("/snap/") && !item.mount.startsWith("/run/snapd/") && item.type !== "squashfs")
      .sort((a, b) => b.percent - a.percent)[0];
    if (hotFs) push(hotFs.percent >= 95 ? "critical" : "warning", t("currentState"), "FS", state.lang === "zh" ? `当前文件系统 ${hotFs.mount} 使用率 ${pct(hotFs.percent, 1)}。` : `Filesystem ${hotFs.mount} is currently ${pct(hotFs.percent, 1)} full.`);
  }

  if (cpuCritical) push("critical", t("historyState"), "CPU", state.lang === "zh" ? `CPU 曾 ${cpuCritical} 次超过 95%，可能存在计算密集型任务或进程异常。` : `CPU exceeded 95% ${cpuCritical} times, suggesting heavy compute or runaway processes.`, cpuCritical);
  else if (cpuHigh) push("warning", t("historyState"), "CPU", state.lang === "zh" ? `CPU 曾 ${cpuHigh} 次超过 85%，建议查看对应时间点的进程排行。` : `CPU exceeded 85% ${cpuHigh} times; inspect process activity around those timestamps.`, cpuHigh);

  if (memCritical) push("critical", t("historyState"), t("memory"), state.lang === "zh" ? `内存曾 ${memCritical} 次超过 95%，存在 OOM 或频繁换页风险。` : `Memory exceeded 95% ${memCritical} times; OOM or paging pressure is possible.`, memCritical);
  else if (memHigh) push("warning", t("historyState"), t("memory"), state.lang === "zh" ? `内存曾 ${memHigh} 次超过 85%，建议关注缓存、常驻服务或泄漏。` : `Memory exceeded 85% ${memHigh} times; check caches, resident services, or leaks.`, memHigh);

  if (diskBusyHigh) push("warning", t("historyState"), t("diskBusy"), state.lang === "zh" ? `磁盘忙碌度曾 ${diskBusyHigh} 次超过 85%，可能出现 I/O 等待。` : `Disk busy exceeded 85% ${diskBusyHigh} times; I/O wait may be present.`, diskBusyHigh);
  if (loadHigh) push("warning", t("historyState"), t("loadTrend"), state.lang === "zh" ? `1 分钟负载曾 ${loadHigh} 次高于 CPU 核心数，系统可能排队等待。` : `1-minute load exceeded CPU core count ${loadHigh} times; runnable work may be queued.`, loadHigh);

  return anomalies;
}

function initCharts() {
  if (!window.echarts) {
    $("hostMeta").textContent = "ECharts 未加载，请确认浏览器可以访问 CDN 或改为本地 echarts.min.js。";
    return false;
  }
  state.charts.cpuMem = echarts.init($("cpuMemChart"));
  state.charts.load = echarts.init($("loadChart"));
  state.charts.network = echarts.init($("networkChart"));
  state.charts.disk = echarts.init($("diskChart"));
  state.charts.process = echarts.init($("processChart"));
  window.addEventListener("resize", () => Object.values(state.charts).forEach((chart) => chart.resize()));
  return true;
}

function pointData(points, name) {
  return points.map((point) => [point.ts, point[name]]);
}

function zeroPoint(ts) {
  return {
    ts,
    cpu: 0,
    memory: 0,
    swap: 0,
    load1: 0,
    load5: 0,
    load15: 0,
    rx: 0,
    tx: 0,
    diskRead: 0,
    diskWrite: 0,
    diskBusy: 0,
    processTotal: 0,
    processRunning: 0,
  };
}

function visibleHistory(points, latest, rangeSeconds) {
  const end = latest?.timestamp || Date.now();
  if (points.length > 1) return points;
  if (points.length === 1) {
    return [{ ...points[0], ts: end - rangeSeconds * 1000 }, points[0]];
  }
  return [zeroPoint(end - rangeSeconds * 1000), zeroPoint(end)];
}

function appendCurrent(points, latest, values) {
  if (!latest) return points;
  const last = points.at(-1);
  const current = { ts: latest.timestamp, ...values };
  if (last && Math.abs(last.ts - current.ts) < 1000) {
    return [...points.slice(0, -1), { ...last, ...current }];
  }
  return [...points, current];
}

function realtimeMark(ts) {
  if (!ts) return undefined;
  return {
    silent: true,
    symbol: "none",
    label: { formatter: t("realtimeState"), color: palette.muted },
    lineStyle: { color: palette.muted, type: "dashed", width: 1 },
    data: [{ xAxis: ts }],
  };
}

function setChart(chart, option) {
  chart.setOption(option, true);
}

function renderCharts(data) {
  const { latest, rangeSeconds } = data;
  const rawPoints = data.points;
  const points = visibleHistory(rawPoints, latest, rangeSeconds);
  const historyEnd = rawPoints.at(-1)?.ts;
  const realtimeLine = realtimeMark(historyEnd);
  const cpuMemPoints = appendCurrent(points, latest, latest ? {
    cpu: latest.cpu.percent,
    memory: latest.memory.percent,
    swap: latest.memory.swapPercent,
  } : {});
  const loadPoints = appendCurrent(points, latest, latest ? {
    load1: latest.host.load[0],
    load5: latest.host.load[1],
    load15: latest.host.load[2],
  } : {});
  const processPoints = appendCurrent(points, latest, latest ? {
    processTotal: latest.processes.total,
    processRunning: latest.processes.running,
  } : {});
  const networkPoints = appendCurrent(points, latest, latest ? {
    rx: latest.network.reduce((sum, item) => sum + item.rxBytesPerSecond, 0),
    tx: latest.network.reduce((sum, item) => sum + item.txBytesPerSecond, 0),
  } : {});
  const diskPoints = appendCurrent(points, latest, latest ? {
    diskRead: latest.disks.reduce((sum, item) => sum + item.readBytesPerSecond, 0),
    diskWrite: latest.disks.reduce((sum, item) => sum + item.writeBytesPerSecond, 0),
    diskBusy: latest.disks.reduce((max, item) => Math.max(max, item.busyPercent), 0),
  } : {});
  const cpuMarks = anomalyPoints(rawPoints, "cpu", 85, "CPU");
  const memMarks = anomalyPoints(rawPoints, "memory", 85, t("memory"));
  const diskMarks = anomalyPoints(rawPoints, "diskBusy", 85, t("diskBusy"));
  const cpuThresholdLine = { silent: true, symbol: "none", lineStyle: { color: palette.red, type: "dashed" }, data: [{ yAxis: 85, name: "85%" }] };
  setChart(state.charts.cpuMem, {
    ...baseChart(),
    yAxis: { ...baseChart().yAxis, max: 100, axisLabel: { color: palette.muted, formatter: "{value}%" } },
    series: [
      series("CPU", pointData(cpuMemPoints, "cpu"), palette.green, {
        areaStyle: { color: "rgba(85, 214, 139, 0.12)" },
        markLine: cpuThresholdLine,
        markPoint: { symbolSize: 42, data: cpuMarks },
      }),
      series(t("memory"), pointData(cpuMemPoints, "memory"), palette.yellow, { markLine: realtimeLine, markPoint: { symbolSize: 42, data: memMarks } }),
      series("Swap", pointData(cpuMemPoints, "swap"), palette.purple),
    ],
  });

  setChart(state.charts.load, {
    ...baseChart({ compact: true }),
    series: [
      series("load1", pointData(loadPoints, "load1"), palette.green, { markLine: realtimeLine }),
      series("load5", pointData(loadPoints, "load5"), palette.cyan),
      series("load15", pointData(loadPoints, "load15"), palette.yellow),
    ],
  });

  setChart(state.charts.network, {
    ...baseChart(),
    yAxis: { ...baseChart().yAxis, axisLabel: { color: palette.muted, formatter: (value) => rate(value) } },
    tooltip: { ...baseChart().tooltip, valueFormatter: rate },
    series: [
      series("RX", pointData(networkPoints, "rx"), palette.cyan),
      series("TX", pointData(networkPoints, "tx"), palette.green, { markLine: realtimeLine }),
    ],
  });

  setChart(state.charts.disk, {
    ...baseChart(),
    yAxis: { ...baseChart().yAxis, axisLabel: { color: palette.muted, formatter: (value) => rate(value) } },
    tooltip: { ...baseChart().tooltip, valueFormatter: rate },
    series: [
      series("Read", pointData(diskPoints, "diskRead"), palette.cyan),
      series("Write", pointData(diskPoints, "diskWrite"), palette.yellow),
      series(t("diskBusy"), pointData(diskPoints, "diskBusy"), palette.red, {
        yAxisIndex: 0,
        lineStyle: { width: 1, color: palette.red, type: "dashed" },
        markLine: realtimeLine,
        markPoint: { symbolSize: 42, data: diskMarks },
      }),
    ],
  });

  setChart(state.charts.process, {
    ...baseChart({ compact: true }),
    series: [
      series("total", pointData(processPoints, "processTotal"), palette.green, { markLine: realtimeLine }),
      series("running", pointData(processPoints, "processRunning"), palette.red),
    ],
  });
}

function renderSummary(data) {
  const { latest, stats, points } = data;
  state.latest = latest;
  const anomalies = detectAnomalies(data);
  syncRangeOptions(data.maxRangeSeconds || data.retentionSeconds);
  $("connection").textContent = t("online");
  $("connection").classList.add("online");

  if (latest) {
    $("hostName").textContent = latest.host.name;
    $("hostMeta").textContent = `${latest.host.platform} · ${t("retain")} ${duration(data.retentionSeconds)} · ${t("sampleEvery")} ${data.sampleIntervalSeconds}s ${t("sampling")}`;
    $("latestTime").textContent = dateTime(latest.timestamp);
    $("latestCpu").textContent = pct(latest.cpu.percent, 1);
    $("latestMem").textContent = `${pct(latest.memory.percent, 1)} · ${bytes(latest.memory.used)} / ${bytes(latest.memory.total)}`;
    $("latestSwap").textContent = pct(latest.memory.swapPercent, 1);
    const latestDiskBusy = latest.disks.length ? Math.max(...latest.disks.map((item) => item.busyPercent), 0) : null;
    $("latestDiskBusy").textContent = latestDiskBusy === null ? "--" : pct(latestDiskBusy, 1);
    $("latestProcesses").textContent = `${latest.processes.running} / ${latest.processes.total}`;
    $("sysstatState").textContent = latest.host.sysstat.available ? t("available") : t("unavailable");
  }

  $("cpuSummary").textContent = `${pct(stats.cpu.avg, 1)} / ${pct(stats.cpu.max, 1)}`;
  $("memSummary").textContent = `${pct(stats.memory.avg, 1)} / ${pct(stats.memory.max, 1)}`;
  $("netSummary").textContent = rate(Math.max(stats.rx.max, stats.tx.max));
  $("sampleSummary").textContent = `${points.length} / ${data.totalSamples}`;

  const visiblePoints = visibleHistory(points, latest, data.rangeSeconds);
  const first = visiblePoints[0]?.ts;
  const last = latest?.timestamp || points.at(-1)?.ts;
  $("cpuWindow").textContent = first && last ? `${dateTime(first)} - ${dateTime(last)}` : t("noHistory");
  renderAlerts(anomalies);
}

function renderAlerts(anomalies) {
  const panel = $("alertPanel");
  panel.className = `info-panel ${anomalies.some((item) => item.level === "critical") ? "critical" : anomalies.length ? "warning" : "ok"}`;
  $("alertTitle").textContent = anomalies.length ? t("alertTitle") : t("infoTitle");
  $("alertBody").innerHTML = anomalies.length
    ? anomalies.map((item) => `<span class="alert-item"><strong>${item.source} · ${item.metric}</strong>${item.message}</span>`).join("")
    : t("noAlerts");
}

async function loadHistory() {
  try {
    const range = $("rangeSelect").value;
    const response = await fetch(`/api/history?range=${range}&limit=1200`, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    renderSummary(data);
    renderCharts(data);
  } catch (error) {
    $("connection").textContent = t("offline");
    $("connection").classList.remove("online");
    $("hostMeta").textContent = `${t("historyFailed")}：${error.message}`;
  }
}

function schedule() {
  if (state.timer) clearInterval(state.timer);
  state.timer = setInterval(loadHistory, Number($("refreshSelect").value));
}

if (initCharts()) {
  syncLanguage();
  syncTheme();
  $("langToggle").addEventListener("click", () => {
    state.lang = state.lang === "zh" ? "en" : "zh";
    localStorage.setItem("syswatch.lang", state.lang);
    syncLanguage();
    syncTheme();
    loadHistory();
  });
  $("themeToggle").addEventListener("click", () => {
    state.theme = state.theme === "dark" ? "light" : "dark";
    localStorage.setItem("syswatch.theme", state.theme);
    syncTheme();
    loadHistory();
  });
  $("rangeSelect").addEventListener("change", loadHistory);
  $("refreshSelect").addEventListener("change", () => {
    schedule();
    loadHistory();
  });
  schedule();
  loadHistory();
}
