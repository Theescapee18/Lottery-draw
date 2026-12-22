# 校园扫码抽奖

支持10位数字学号报名、同场学号去重、多活动切换和独立保存，以及现场3D大屏抽奖。

项目源码位于 [`lottery-lan/`](lottery-lan/)。

## 本地启动

需要 Node.js 24 或更新版本。在仓库根目录运行：

```sh
cd lottery-lan
npm --prefix server ci
npm --prefix product ci
npm --prefix product run build
node launcher.cjs
```

打开 `http://127.0.0.1:8888`，后台只需输入密码 **`303`**，无需用户名。学生扫码报名不需要后台密码。

## 密码与部署配置

默认后台密码 `303` 已包含在源码和Docker Compose配置中，克隆后无需另外提供密码文件。首次启动也可通过 `ADMIN_PASSWORD` 指定密码；已有数据库的密码请在后台“部署与密码”中修改。

- [环境变量配置模板](lottery-lan/.env.example)
- [Docker Compose配置](lottery-lan/compose.yaml)
- [使用说明](lottery-lan/使用说明.md)
- [服务器部署说明](lottery-lan/服务器部署.md)

活动名单、数据库、登录会话、本地依赖与构建产物不纳入Git仓库。

## 许可

基于 [MengXinChao-tyut/lottery-lan](https://github.com/MengXinChao-tyut/lottery-lan) 和 [moshang-ax/lottery](https://github.com/moshang-ax/lottery) 改造，采用 [MIT许可](lottery-lan/LICENSE)，保留上游版权声明。
