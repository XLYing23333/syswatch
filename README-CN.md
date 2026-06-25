# SysWatch

<p align="center">
  <img src="static/favicon.svg" width="112" height="112" alt="SysWatch icon">
</p>

<p align="center">
  一个轻量的 Linux 历史系统状态可视化工具，基于 sysstat、ECharts 和 Python。
</p>

<p align="center">
  <a href="README.md">English</a> | <a href="README-CN.md">中文</a>
</p>

## 项目简介

SysWatch 用于记录 Linux 系统状态，并通过 WebUI 展示历史性能趋势。它的重点不是只展示当前状态，而是保留过去一段时间的 CPU、内存、负载、网络、磁盘 I/O 和进程数量，方便回看、分析和定位异常。

后端通过 `sadf` 读取 `/var/log/sysstat` 下的 sysstat 历史归档，并提供静态页面和 JSON API。前端使用 ECharts 绘制历史图表，使用 Bootstrap Icons 作为按钮图标，支持中英文切换和 Light/Dark 模式。

## 功能特性

- CPU、内存、负载、网络、磁盘 I/O、进程数量历史图表
- 历史数据来自 sysstat，不使用自定义数据库或后台采样器
- 支持配置监听地址、端口和 sysstat 归档目录
- 支持从 5 分钟到 7 天的细粒度时间范围
- 异常检测、红色图表标注和 INFO 提醒框
- 中英文切换
- Light/Dark 模式切换
- SVG favicon 和轻量静态前端
- 可检测 `sar`、`iostat`、`mpstat`、`pidstat` 等 sysstat 工具是否可用

## 环境要求

- 已启用 sysstat 采集的 Linux
- Python 3.10+
- 浏览器可以访问 ECharts 和 Bootstrap Icons CDN
- `sysstat` 包中的 `sadf`

## 快速开始

```bash
python3 server.py
```

打开：

```text
http://127.0.0.1:8765
```

使用命令行参数指定监听地址：

```bash
python3 server.py --host 0.0.0.0 --port 9000
```

也可以使用环境变量作为默认值：

```bash
HOST=0.0.0.0 PORT=9000 python3 server.py
```

命令行参数优先级高于环境变量。

## 配置项

| 配置 | 默认值 | 说明 |
| --- | --- | --- |
| `--host` / `HOST` | `127.0.0.1` | HTTP 监听地址 |
| `--port` / `PORT` | `8765` | HTTP 监听端口 |
| `SYSSTAT_DIR` | `/var/log/sysstat` | sysstat 历史归档目录 |
| `MAX_RANGE_SECONDS` | `2592000` | 最大查询窗口，用于控制性能，默认 30 天 |
| `SYSSTAT_GAP_SECONDS` | `1800` | 相邻采样超过该阈值时按停机/缺失处理，并填充 0 点 |

示例：

```bash
SYSSTAT_DIR=/var/log/sysstat MAX_RANGE_SECONDS=1209600 SYSSTAT_GAP_SECONDS=1800 python3 server.py --host 0.0.0.0 --port 9000
```

## 时间范围

WebUI 支持：

- 5 分钟、15 分钟、30 分钟
- 1 小时、3 小时、6 小时、12 小时、24 小时
- 3 天、7 天

最长时间范围会根据 sysstat 实际归档保留时间和 `MAX_RANGE_SECONDS` 动态调整；超过可用窗口的选项会被隐藏。

## 异常检测

异常检测会结合 sysstat 历史数据和当前 `/proc` 快照：

| 指标 | 提醒 | 严重 |
| --- | --- | --- |
| 历史 CPU | `>= 85%` | `>= 95%` |
| 当前 CPU | `>= 85%` | `>= 95%` |
| 历史内存 | `>= 85%` | `>= 95%` |
| 当前内存 | `>= 85%` | `>= 95%` |
| 历史磁盘忙碌度 | `>= 85%` | - |
| 历史/当前系统负载 | 1 分钟负载高于 CPU 核心数 | - |
| 当前文件系统使用率 | `>= 90%` | `>= 95%` |

检测到异常后，页面会在 INFO 框中用“当前”或“历史”标明来源；历史异常还会在图表中使用红色点或阈值线标注。

## API

### `GET /api/metrics`

返回最新一次历史快照。如果数据库中还没有样本，会立即采集一次。

### `GET /api/history`

查询历史采样数据。

参数：

| 名称 | 默认值 | 说明 |
| --- | --- | --- |
| `range` | `3600` | 回看时间窗口，单位秒 |
| `limit` | `900` | 降采样后的最大返回点数 |

示例：

```text
/api/history?range=3600&limit=1200
```

### `GET /api/health`

返回简单健康状态。

## 数据来源

- 历史 CPU：`sadf -j ... -- -u`
- 历史内存：`sadf -j ... -- -r`
- 历史负载和进程数量：`sadf -j ... -- -q`
- 历史网络：`sadf -j ... -- -n DEV`
- 历史磁盘 I/O：`sadf -j ... -- -d`
- 当前主机快照：`/proc`

SysWatch 不写入历史指标。请确保宿主机已经启用 sysstat 采集；很多发行版会通过 sysstat service 或 timer 完成这件事。

如果 sysstat 两个采样点之间出现较长空档，SysWatch 会把这段时间视为停机或数据缺失，并插入 0 值点，避免图表在没有采集数据的时间段画出假的趋势线。

## 前端资源

前端通过 CDN 加载：

```html
https://cdn.jsdelivr.net/npm/bootstrap-icons@1/font/bootstrap-icons.css
https://cdn.jsdelivr.net/npm/echarts@5/dist/echarts.min.js
```

如果部署环境不能访问外网，可以把这些资源下载到 `static/`，然后修改 `static/index.html` 中的引用路径。

## 项目结构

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

## 说明

SysWatch 保持小而轻量，适合单机系统观察、临时诊断和基础历史趋势分析。它不依赖 Prometheus、Grafana 或自定义指标数据库。
