# MotoGPS · 摩托车智能终端（ESP32-S3 圆屏 + iOS App + 导航网关）

一套完整的摩托车导航与骑行信息系统：微雪 **ESP32-S3-Touch-AMOLED-1.75C** 1.75 英寸圆形 AMOLED 屏作为车机终端，通过 BLE 与 iPhone App 连接；App 负责定位、路线规划、周边真实街区底图与天气；网关提供路线、地点搜索与底图瓦片。

本仓库包含**完整可复现的全部源码、已验证的预编译圆屏固件、免实名免费网关部署产物与 GitHub Actions 自动编译配置**。所有配置示例均使用通用占位符，不含任何个人账号、域名或密钥。

---

## 目录

- [功能特性](#功能特性)
- [硬件与软件要求](#硬件与软件要求)
- [仓库结构](#仓库结构)
- [快速开始](#快速开始)
- [网关配置（重点）](#网关配置重点)
  - [方案 A：Cloudflare Pages 免费网关（推荐）](#方案-acloudflare-pages-免费网关推荐)
  - [方案 B：Cloudflare Workers + R2](#方案-bcloudflare-workers--r2)
  - [方案 C：自建 Node.js + 高德 Web 服务](#方案-c自建-nodejs--高德-web-服务)
  - [App 内填写网关地址](#app-内填写网关地址)
- [小圆屏固件：烧录与编译](#小圆屏固件烧录与编译)
- [iOS App：编译与 IPA 安装](#ios-app编译与-ipa-安装)
- [页面与交互说明](#页面与交互说明)
- [BLE 协议概览](#ble-协议概览)
- [数据源与隐私](#数据源与隐私)
- [故障排查](#故障排查)
- [开发与测试](#开发与测试)
- [许可与署名](#许可与署名)

---

## 功能特性

### 圆屏（ESP32-S3 / LVGL 9.5）

| 能力 | 说明 |
| --- | --- |
| 导航页 | 转向引导卡片、距离、进度弧、真实道路与建筑底图、车辆标记 |
| **巡航模式** | 未选择目的地时自动进入：显示 `CRUISE`、车辆标记、真实道路与建筑、实时速度与限速；**不显示导航路线与引导卡片** |
| **巡航位置平滑** | 采用「轻量姿态帧」重锚投影原点（位移 ≥ 8 m 且间隔 ≥ 0.35 s），底图不整窗重建、不闪烁；完整场景生成期间自动暂停姿态帧避免乱序 |
| **速度页（第 2 页）** | 实时速度保留 **1 位小数**；原 `LIVE SPEED` 位置改为显示 `AVG xx.x km/h`（无数据时 `AVG --.- km/h`），其上方新增 `DIST xx.x km` 行驶里程；两者字体/颜色/字距一致，与表盘弧线、刻度及单位互不遮挡 |
| **平均时速与里程规则** | 一次开机周期内**巡航与导航统一累计**，速度为 0（< 0.2 km/h）自动暂停累计，停车不拉低均值；关机重启清零重新计算；定位空档 > 10 s 忽略，避免断线外推污染。行驶里程与平均速度共用同一累计器：每条 5 Hz `NavigationSnapshot` 到达时即用**梯形积分** `(v₁+v₂)/2 × Δt` 累加，不受屏幕渲染合并影响 |
| **底图净化** | 移除所有装饰性同心圆、径向刻度与静态方格网格，只渲染手机下发的真实 `MapScene` 街道与楼房 |
| 天气页 | 当前天气、逐小时降水、天气图标；逐小时栏整体内收上移，避免左右两侧降水数值被圆形屏幕边缘裁切；连接后自动刷新并按低频定时更新 |
| **显示稳定性** | QSPI 时钟降至 28 MHz 留足 GDMA/PSRAM 裕量，并加入连续无帧自检与 SPI 事务自恢复，避免刷新天气时 `DMA TX underflow` 导致永久卡屏 |
| 其他 | 触摸翻页、圆屏向手机发送翻页指令、IMU 航向、媒体控制、运动相机状态 |

### iPhone App（Swift / SwiftUI）

- 精确持续定位（前/后台）、BLE 中央设备连接与状态恢复
- 地点搜索、路线规划、多路线预览、模拟导航
- 周边离线/在线地图场景生成（`MapScene`）与 GCJ-02 坐标转换
- **未导航时约 1 Hz 巡航定位**：发送 `stateName = "cruise"` 的 `NavigationSnapshot`（含速度、航向、定位质量）+ 周边 `MapScene`；开始导航自动暂停巡航，结束导航自动恢复
- **定位超时看门狗**：超过 4 秒无有效定位即发送零速度快照，防止速度页卡在旧值
- **天气自动刷新**：BLE 连接建立约 2 秒后自动刷新一次，连接期间每 **30 分钟**低频更新，断连即暂停定时任务；手动「刷新」按钮始终可用
- 导航网关设置入口（可随时切换自己的网关地址并「测试连接」）

---

## 硬件与软件要求

### 硬件

| 项目 | 规格 |
| --- | --- |
| 开发板 | Waveshare ESP32-S3-Touch-AMOLED-1.75C |
| 主控 | ESP32-S3，32 MB Flash，8 MB PSRAM |
| 屏幕 | 1.75 英寸圆形 AMOLED，466 × 466，CO5300 / QSPI / RGB565 |
| 触摸 | CST9217 电容触摸 |
| 传感器 | QMI8658 六轴 IMU |
| 电源 | AXP2101，USB-C / 配套锂电池 |
| 手机 | iPhone，iOS 17+，支持蓝牙 LE 与后台定位 |

准备一条支持数据传输的 USB-C 线；使用电池时按板卡规格选择插头与极性。刷写前核对完整板型并先做完整 Flash 备份。

### 软件

| 用途 | 版本 |
| --- | --- |
| 圆屏固件源码编译 | ESP-IDF **5.5.5**，Waveshare BSP **3.0.0** |
| 共享 LVGL UI | LVGL **9.5.0 固定提交**（以 `.gitmodules` 为准） |
| iOS App 编译 | macOS + Xcode 16+ / Swift 6 + XcodeGen（`xcodegen`） |
| 网关运行 | Node.js **20+**（推荐 24+）；或 Cloudflare 免费账号 |
| C++ 测试 | CMake + C++17 编译器 |
| Web 预览 | Emscripten + CMake |

---

## 仓库结构

```text
.
├── firmware/                     # 预编译圆屏应用固件（可直接烧录到 0x10000）
│   └── moto_gps_esp32.bin
├── platforms/
│   ├── esp32/                    # ESP32-S3 固件：BLE、显示驱动、导航桥接、分区表
│   ├── ios/                      # iOS App（Swift/SwiftUI）、XcodeGen 工程、单元测试
│   ├── android/                  # 上游保留的 Android 端源码
│   └── web/                      # LVGL WASM 预览壳
├── shared/
│   ├── ble_protocol/             # BLE 二进制协议与编解码（含 Cruise=6）
│   ├── nav_core/                 # 定位、路线、导航状态机
│   ├── nav_presenter/            # NavSnapshot → UI 状态（含开机周期平均速度与行驶里程累计）
│   ├── nav_ui/                   # LVGL 圆屏 UI 与字库
│   ├── offline_map/              # 内置离线底图数据
│   └── coordinates/              # WGS-84 / GCJ-02 转换
├── backend/
│   ├── src/                      # 网关核心：路由、地点、瓦片、缓存、OSRM/OSM/高德 provider
│   ├── cloudflare/               # Workers + R2 部署配置
│   ├── pages-dist/               # Cloudflare Pages 部署产物（_worker.js 已打包）
│   └── .env.example              # 自建 Node.js 网关配置样例
├── scripts/                      # iOS、Web、资源生成脚本
├── docs/                         # 上游详细设计与部署文档
├── tests/                        # C++ 原生测试
├── hardware/                     # 硬件原理图、PCB、结构件资料
├── .github/workflows/            # iOS 未签名 IPA 自动构建（并行多 macOS 镜像）
└── README.md                     # 本文档
```

---

## 快速开始

最短可用路径（无需自己编译任何源码）：

1. 按 [方案 A](#方案-acloudflare-pages-免费网关推荐) 部署一个免费网关，记下 `https://<你的项目名>.pages.dev/`；
2. 按 [小圆屏固件：烧录与编译](#小圆屏固件烧录与编译) 把 `firmware/moto_gps_esp32.bin` 烧录到 `0x10000`；
3. 按 [iOS App：编译与 IPA 安装](#ios-app编译与-ipa-安装) 用 GitHub Actions 编译未签名 IPA 并侧载到 iPhone；
4. App 首次运行允许定位、精确位置、蓝牙权限 → 设置 → 导航网关填入第 1 步地址 → **测试连接** → **保存**；
5. 打开蓝牙，连接广播名为 **`Glimpse`** 的圆屏即可。

---

## 网关配置（重点）

App 的地点搜索、路线规划与周边真实街区底图都通过 HTTPS 网关获取。网关不保存定位轨迹，密钥（如使用高德）只放在服务端。提供三种方案，任选其一。

### 方案 A：Cloudflare Pages 免费网关（推荐）

**优点**：免费、免信用卡、免高德 Key、国内可直连 `pages.dev`，路线使用 OSRM，地点使用 OSM/Photon，底图使用 Protomaps/OSM 瓦片。

1. 注册 Cloudflare 账号（邮箱注册即可，无需绑定支付方式）。
2. 进入 **Workers & Pages → Create → Pages → Upload assets**，填写自定义项目名（例如 `my-moto-gateway`），把本仓库 `backend/pages-dist/` 目录内的文件（`_worker.js`、`index.html`、`wrangler.jsonc`）直接拖入上传并部署。
   - 或使用 CLI（在仓库根目录执行，**必须带 `--no-bundle`**）：
     ```sh
     npx wrangler pages deploy backend/pages-dist \
       --project-name <你的项目名> --no-bundle
     ```
   - ⚠️ 不要省略 `--no-bundle`：Pages 二次打包会把 `node:http` 替换为未实现版本，导致所有请求 503。
3. 部署完成后得到地址 `https://<你的项目名>.pages.dev/`。浏览器打开 `/healthz` 验证：
   ```text
   https://<你的项目名>.pages.dev/healthz
   ```
   应返回 `"status":"ok"` 且 `"ready_for_live_navigation":true`。
4. `backend/pages-dist/_worker.js` 已内置默认 `MOTO_PROVIDER=osrm`，无需额外配置环境变量；如需改用高德，在 Pages 项目 Settings → Environment variables 中设置 `MOTO_PROVIDER=amap` 与 `AMAP_WEB_SERVICE_KEY`。

> 若 `pages.dev` 在当前网络不稳定，可尝试方案 B 或方案 C，或在 Cloudflare 为 Pages 项目绑定自定义域名。

### 方案 B：Cloudflare Workers + R2

适合需要 R2 持久化地图缓存的场景：

```sh
cd backend/cloudflare
npm install
npx wrangler r2 bucket create <你的R2桶名>
# 编辑 wrangler.jsonc：name、vars、r2_buckets bindings
npx wrangler deploy
```

详细变量说明见 `backend/cloudflare/README.md`。默认返回地址形如
`https://moto-gps-gateway.<你的子域>.workers.dev/`（注意国内网络对 `workers.dev` 的访问可能受限）。

### 方案 C：自建 Node.js + 高德 Web 服务

适合希望使用高德路线/地点数据、自有 HTTPS 域名的场景：

```sh
npm ci --prefix backend
npm --prefix backend test
cp backend/.env.example backend/.env
```

编辑 `backend/.env`：

| 配置项 | 说明 |
| --- | --- |
| `MOTO_PROVIDER` | `amap` 真实导航；`osrm` 免费 OSRM；`fixture` 本地协议测试；`disabled` 占位 |
| `AMAP_WEB_SERVICE_KEY` | 自己申请的高德 **Web 服务** Key（仅 `amap` 模式需要） |
| `PORT` | 监听端口，默认 `8787` |
| `WEB_ORIGIN` | Web 调试页面的 Origin，留空表示不限制 |
| `MOTO_MAP_PMTILES_URL` | `auto` 自动选择 Protomaps 构建；可填自有 HTTPS PMTiles 地址；`disabled` 关闭在线底图 |
| `MOTO_MAP_CACHE_DIR` | 瓦片缓存目录，默认 `.cache/map-tiles` |
| `MOTO_MAP_CACHE_MAX_BYTES` | 服务端缓存上限（字节），默认 `1073741824` |

启动：

```sh
node --env-file=backend/.env backend/src/server.js
```

服务默认监听 `127.0.0.1:8787`。用自有 HTTPS 反向代理把 `/moto-gps/api/` 转发到本地服务供手机访问，并配置访问控制、TLS、限流与日志脱敏。验证 `/healthz` 中 `provider` 与 `ready_for_live_navigation`，再做一次真实地点搜索与路线请求。

### App 内填写网关地址

- **运行时修改**：App → **设置** → **导航网关** → 填入完整 HTTPS 地址（**末尾必须带 `/`**）→ **测试连接** → **保存**。
- **编译期默认值**：编辑 `platforms/ios/project.yml` 中的 `MOTOGPSGatewayBaseURL`，例如 `https://YOUR-DOMAIN/moto-gps/api/`，然后执行 `xcodegen generate`。代码中的兜底占位为 `https://example.invalid/moto-gps/api/`，未配置网关时不会连接任何真实服务。
- 已保存的网关配置持久化在 App 的 `UserDefaults` 中；调试时传启动参数 `--moto-reset-gateway` 可重置为编译期默认值。

---

## 小圆屏固件：烧录与编译

### 分区布局

| 分区 | 偏移 | 大小 | 说明 |
| --- | --- | --- | --- |
| `nvs` | `0x9000` | 24 KB | 非易失配置 |
| `phy_init` | `0xf000` | 4 KB | 射频校准 |
| `factory` | `0x10000` | 8 MB | 应用固件 |
| `storage` | 紧随 factory | 7 MB | SPIFFS 离线数据 |

（`platforms/esp32/partitions.csv` 为权威定义。）

### 方式 1：直接烧录预编译固件（推荐）

仓库 `firmware/moto_gps_esp32.bin` 为已验证的应用镜像，烧到 `0x10000` 即可。以 ESP-IDF 自带 `esptool` 为例：

```sh
# 1) 先备份原厂 Flash（PORT 换成实际串口，例如 COM4 或 /dev/ttyUSB0）
python -m esptool --port PORT --baud 460800 read_flash 0x0 0x1000000 backup_16mb.bin

# 2) 写入应用固件
python -m esptool --port PORT --baud 460800 --before default_reset --after hard_reset \
  write_flash 0x10000 firmware/moto_gps_esp32.bin
```

如果使用 `idf.py`：

```sh
idf.py -C platforms/esp32 -p PORT flash monitor
```

> 首次写入或换板时建议使用 `idf.py flash`，它会同时写入 bootloader、分区表与应用；仅更新应用时按上面 `0x10000` 单分区写入即可。

### 方式 2：从源码编译

```sh
git clone --recurse-submodules <本仓库地址>
cd <仓库目录>

# 激活 ESP-IDF 5.5.5 环境后
idf.py -C platforms/esp32 set-target esp32s3
idf.py -C platforms/esp32 build
idf.py -C platforms/esp32 -p PORT flash monitor
```

`--recurse-submodules` 会拉取固定提交的 `third_party/lvgl`；若使用 ZIP 下载，需将 LVGL 对应提交源码放入 `third_party/lvgl/`。ESP-IDF 会在首次编译自动下载 `managed_components` 中的 Waveshare BSP。

启动后设备以 **`Glimpse`** 广播 BLE。

---

## iOS App：编译与 IPA 安装

### 方式 1：GitHub Actions 自动编译未签名 IPA（无需 Mac）

本仓库 `.github/workflows/ios-sideload.yml` 会在推送到 `platforms/ios/**`、`shared/**`、`scripts/ios/**` 或 workflow 文件，或手动触发 `Run workflow` 时自动构建。

为提高托管 macOS 容量紧张时抢到构建机的概率，workflow 使用 `strategy.matrix` 并行发起 `macos-15`、`macos-14`、`macos-15-intel` 三个 job（`cancel-in-progress: false`、`fail-fast: false`），并跳过耗时的模拟器 UI 测试，只编译并打包未签名 IPA。**任意一个 job 成功即可**：

1. 打开仓库的 **Actions → iOS sideload build**；
2. 等待任一 `build (macos-xx)` job 变绿（若长时间排队，只点该 run 的 `Re-run failed jobs`，勿重复触发新 run）；
3. 在该 run 底部 **Artifacts** 下载 `Glimpse-unsigned-IPA-<镜像名>`，解压得到 `*.ipa` 与 `SHA256SUMS.txt`；
4. 用你惯用的侧载工具对未签名 IPA 重签名后安装到 iPhone。

> 若 GitHub 官方托管 macOS runner 暂时容量不足（报错 `The job was not acquired by Runner of type hosted even after multiple attempts` 且 `runner_id: 0`），这与代码无关：错峰重试、在自有 Mac 上注册 self-hosted runner，或使用其他 macOS CI 服务均可解决。

### 方式 2：本地 Xcode 编译

```sh
# 修改 platforms/ios/project.yml：
#   MOTOGPSGatewayBaseURL = 你的网关 HTTPS 地址
#   PRODUCT_BUNDLE_IDENTIFIER = 你自己的唯一标识
#   DEVELOPMENT_TEAM = 你的 Apple 开发者团队 ID
(cd platforms/ios && xcodegen generate)
open platforms/ios/MotoGPS.xcodeproj
```

在 Xcode 中选择 MotoGPS scheme 与已信任的 iPhone，按提示完成签名后 Run 安装。首次运行允许定位、精确位置、蓝牙权限。

### 首次连接检查清单

- iPhone 蓝牙开启，App 有定位与蓝牙权限，并允许后台定位；
- 网关地址末尾带 `/`，`/healthz` 返回 `status: ok`；
- 圆屏已烧录本仓库固件，广播名 `Glimpse`；
- 在 App 中连接圆屏，等待协议握手完成（显示 `V1`）。

---

## 页面与交互说明

圆屏支持触摸/翻页，主要页面：

1. **导航 / 巡航页（第 1 页）**
   - **未选择目的地**：自动进入巡航模式，状态显示 `CRUISE`，显示实时速度徽标、车辆标记、限速与周边真实道路/建筑；不绘制导航路线、不显示引导卡片。位置按 ≥ 8 m 位移平滑重锚。
   - **导航中**：显示路线、转向引导、距离与进度弧，同时保留真实街区底图。
   - 底图只来自手机下发的真实 `MapScene`，无装饰圆圈与静态方格。
2. **速度页（第 2 页）**
   - 中央大号数字为实时速度，**保留 1 位小数**（如 `42.6`）；
   - 底部原 `LIVE SPEED` 位置显示 `AVG xx.x km/h`，为**本次开机以来的平均时速**；其上一行显示 `DIST xx.x km`，为**本次开机以来的行驶里程**。两者均按巡航与导航统一累计，逐条 5 Hz 速度报文梯形积分（不受屏幕渲染合并影响），速度 < 0.2 km/h 时暂停计算，关机重启清零。
3. **天气页**：显示当前天气与逐小时降水（逐小时栏已内收上移，左右降水数值如 `0.1mm` 完整可见）。App 与圆屏连接后自动刷新天气，连接期间每 30 分钟更新一次，断连暂停；也可在 App「天气数据」区手动刷新。
4. **其他页**：航向/指南针、媒体控制、运动相机状态等。

---

## BLE 协议概览

自定义 GATT 服务由圆屏作为外设广播（`Glimpse`），App 作为中央设备连接。核心消息（详见 `shared/ble_protocol/include/moto/ble_protocol/ble_protocol.hpp`）：

| 消息 | 编号 | 方向 | 用途 |
| --- | --- | --- | --- |
| `NavigationSnapshot` | `0x10` | App → 屏 | 导航/巡航状态、速度（0.1 km/h）、航向、定位质量、显示页、转向与限速 |
| `RouteGeometry` | `0x11` | App → 屏 | 路线折线 |
| `MapScene` | `0x14` | App → 屏 | 周边道路/建筑几何与投影原点 `view_origin`；仅含新原点、无几何时为巡航轻量姿态帧 |
| 天气 / 逐小时降水 | 独立消息 | App → 屏 | 天气与逐小时降水（兼容旧版协议） |

`NavigationState` 新增 `Cruise = 6`：固件在 `Cruise` 下隐藏引导与路线，仅展示道路/建筑、车辆标记、速度徽标与 `CRUISE` 状态；`MapScene` 姿态帧只重锚投影原点、保留已加载底图。iOS 侧 `MotoBLEProtocolBridge.mm` 将字符串 `"cruise"` 映射为 `NavigationState::Cruise`。

---

## 数据源与隐私

| 功能 | 数据源 | 说明 |
| --- | --- | --- |
| 路线（免费模式） | OSRM 公共实例 | 免 Key；**无实时路况** |
| 地点搜索（免费模式） | OpenStreetMap / Photon | 免 Key |
| 底图瓦片 | Protomaps / OpenStreetMap | 道路数据 © OpenStreetMap contributors |
| 路线/地点（高德模式） | 高德 Web 服务 | 需自有 Key，仅保存在服务端 |
| 天气与逐小时降水 | Open-Meteo | 免 Key；定位仅用于本地天气查询 |
| 定位 | iPhone CoreLocation | 用于本机导航与巡航地图锚点；不上传轨迹到项目服务器 |

断网时 App 仍可使用内置的离线底图包；在线路线、搜索与周边街区底图需要手机联网。

---

## 故障排查

| 现象 | 排查方向 |
| --- | --- |
| App「测试连接」失败 | 网关地址末尾需带 `/`；浏览器打开 `<网关>/healthz` 应见 `status: ok`；切换 WiFi/蜂窝网络；Pages 部署必须 `--no-bundle` |
| 网关 503 | 多为 Pages 二次打包破坏了 `node:http`；重新用 `--no-bundle` 部署 `backend/pages-dist/` |
| 圆屏显示 `CRUISE` 但无道路 | 首次进入新区域需等手机生成第一窗完整 `MapScene`；确认已配置网关且手机联网；之后姿态帧会恢复平滑 |
| 巡航位置偶发跳动 | 姿态帧在完整场景生成期间自动暂停；若地图包为空会等待首个完整场景 |
| 第 2 页速度偶尔卡住 | 已加入 4 秒定位超时看门狗，超时自动归零；确认 App 后台定位权限开启 |
| 导航中翻页偶发卡顿/跳回导航页 | 翻页 BLE 指令由独立低优先级任务异步发送；导航页任意位置的水平滑动都会立即翻页（慢滑不再被判成地图平移）；切页时不触发额外的全量地图投影与重绘；等待手机回显 `PageSelected` 后再同步页面（6 s 兜底）；确保烧录本仓库最新固件 |
| 行驶里程与手机记录相差较大 | 里程已在 BLE 接收端逐条 5 Hz 梯形积分，避免屏幕低帧率合并丢样本；剩余少量偏差来自手机 GPS 多普勒瞬时速度本身的测量噪声 |
| 刷新天气后屏幕卡住 | 已通过 28 MHz QSPI + 显示健康自检自恢复修复；确保烧录的是本仓库固件 |
| GitHub Actions 一直排队/被取消 | 属 GitHub 托管 macOS runner 容量问题（与代码无关）；只对该 run 点 `Re-run failed jobs`，或错峰/改用自托管 Mac |
| BLE 连接不上 | 确认圆屏广播名 `Glimpse`、App 蓝牙权限与协议握手显示 `V1`；必要时重启圆屏并忘记蓝牙配对后重连 |

---

## 开发与测试

```sh
# C++ 原生测试
cmake -S . -B build/native -DMOTO_BUILD_WEB=OFF -DMOTO_BUILD_TESTS=ON
cmake --build build/native --parallel 4
ctest --test-dir build/native --output-on-failure

# 网关 Node.js 测试
npm ci --prefix backend && npm --prefix backend test

# Web 预览（需 Emscripten）
./scripts/build_web.sh
python3 -m http.server 4173 --directory .
# 浏览器打开 http://127.0.0.1:4173/platforms/web/shell/index.html?demo=1
```

修改 BLE 协议时需同步更新两端实现与 golden fixture；修改地图数据时保留 OSM 来源、许可与署名。

---

## 许可与署名

本项目基于上游开源项目 **Glimpse / moto-gps-waveshare** 二次开发，遵循 PolyForm Noncommercial 1.0.0 非商业许可。允许个人学习、研究、非商业使用与修改；分发源码、修改版、固件或 App 时必须携带 `LICENSE.md` 与 `NOTICE` 中的上游作者署名声明。第三方库、字体与地图数据分别遵循各自原许可证；OpenStreetMap 数据 © OpenStreetMap contributors（ODbL 1.0）。
