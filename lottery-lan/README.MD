# 校园扫码抽奖 · 多活动服务器版

学生扫码填写姓名与 **10位数字学号**，主持人在后台管理多场活动，并使用 Three.js 大屏开奖。

- 学号以字符串保存，保留开头的0；同一学号在同场活动只能报名一次，不同活动可分别参加。
- 新建、切换、删除活动；名单、奖项、二维码和中奖结果按活动独立保存。
- 后台仅输入密码，无用户名、账号注册；初始密码按本项目配置为 `303`，学生报名无需密码。
- SQLite 事务与唯一索引保证同场去重，服务重启后数据保留。
- 姓名、学号大屏展示，报名名单与中奖记录导出 Excel，所有活动导出 JSON 备份。
- 服务器部署支持 Docker Compose 或 Node.js 24 + Nginx + systemd。

## 本地运行

需要 Node.js **24或更新版本**。

```sh
npm --prefix server ci
npm --prefix product ci
npm --prefix product run build
node launcher.cjs
```

访问 `http://127.0.0.1:8888`，输入后台密码 `303`。依赖安装和构建完成后，Windows 也可双击 `启动抽奖.cmd`。

详细操作见 [使用说明](使用说明.md)，服务器安装、反向代理与备份见 [服务器部署](服务器部署.md)。

## 验证

```sh
node --test server/test/*.test.js tests/*.test.cjs product/test/*.test.mjs
npm --prefix product run build
```

测试使用独立临时数据库，不修改正式活动数据。

## 来源与许可

基于 [MengXinChao-tyut/lottery-lan](https://github.com/MengXinChao-tyut/lottery-lan) 改造，沿用其 [moshang-ax/lottery](https://github.com/moshang-ax/lottery) 的 Three.js 抽奖效果。保留上游版权声明，采用 MIT 许可，见 [LICENSE](LICENSE)。
