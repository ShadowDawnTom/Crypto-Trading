# CoinPulse 现货量化看板

行情强弱、双均线、技术选币、新闻和模拟交易。使用 Node.js 24，无需 npm 安装。每个目录只允许一个进程。仅模拟，无实盘交易密钥。详见[使用说明](使用说明.md)。

## 本地运行

```sh
git clone https://github.com/ShadowDawnTom/Crypto-Trading.git
cd Crypto-Trading
node server.mjs
```

访问 http://127.0.0.1:5178/ 。首次计算需等待。服务每分钟更新行情，约三分钟同步一次新闻。服务器需持续联网并能访问相关公开数据源。网页打开不代表实时数据正常。

## Linux 主机部署

下例用于全新 systemd 主机，预装 Git、Node.js 24 和 Caddy 2.8 或更高版本。已有代理可沿用，避免重复占用端口。先核对 node 的绝对路径，若不同则调整服务文件。普通用户克隆私有仓库时使用自己的只读授权。

```sh
node -v
command -v node
sudo useradd --system --home-dir /opt/coinpulse --shell /usr/sbin/nologin coinpulse
git clone https://github.com/ShadowDawnTom/Crypto-Trading.git coinpulse
sudo mv -T coinpulse /opt/coinpulse
cd /opt/coinpulse
sudo chown -R coinpulse:coinpulse /opt/coinpulse
sudo install -m 644 coinpulse.service /etc/systemd/system/coinpulse.service
sudo systemctl daemon-reload
sudo systemctl enable --now coinpulse
sudo journalctl -u coinpulse -n 30
curl -fsS http://127.0.0.1:5178/api/status | node -e "let s='';process.stdin.setEncoding('utf8').on('data',c=>s+=c).on('end',()=>{const a=JSON.parse(s);console.log(a.offline,a.paused,a.spotWatch?.paused,a.trio?.paused,a.trio?.newsOK)})"
```

正常时依次为 false、false、false、false、true。若暂停或缺失，请检查日志、主机时间、网络和行情源可用性。

## 通过域名访问

1. 将 crypto.shadowdawn.xyz 的 A 记录指向主机公网 IPv4，存在 AAAA 时也要指向可达的 IPv6。允许 TCP 80、443 入站。家用路由器需转发这两个端口，无独立公网地址时可改用带身份验证的出站隧道。不要开放 5178，也不要把源码目录配置成静态站点。
2. 运行 `caddy hash-password` 交互生成哈希。将 [Caddyfile.example](Caddyfile.example) 站点块合入主机的 /etc/caddy/Caddyfile，把占位符替换为完整哈希。先备份已有配置，避免覆盖其他站点。账号为 viewer。凭据不得提交。
3. 执行 `sudo caddy validate --config /etc/caddy/Caddyfile`，通过后执行 `sudo systemctl reload caddy`。若服务尚未启动则执行 `sudo systemctl enable --now caddy`。
4. 使用外网测试 `curl -I https://crypto.shadowdawn.xyz/`，未登录应返回 401。浏览器登录后检查首页、新闻和模拟账本。证书由 Caddy 自动申请。对外分发前请核对数据源许可。

## 保存模拟进度

仓库不含本机运行账本、新闻缓存及独立定时研究。全新启动会初始化模拟账户。要续接原盘，先停两端服务，备份原目录，通过私密通道将同版本的 paper.json、shadow.json、trial.json、forward.json、spot-watch.json、spot-trio.json 一起迁入运行目录并保证 coinpulse 可读写。不要合并不同实例的账本。

更新前停止服务并备份完整目录，更新后启动并复核状态。回滚时停服，恢复配套源码与账本，再启动。撤销公网访问时移除该站点块并重新加载代理。
