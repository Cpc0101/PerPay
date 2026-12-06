# tag 发布与自动部署

稳定 tag `vMAJOR.MINOR.PATCH` 发布后自动部署到腾讯云。进京和 qnq 也支持在 GitHub 发布对应 Release；PerPay 复用原有 tag 发布验收，只部署正式版本。

流程：项目检查 → GitHub runner 构建 → GHCR 镜像 → GitHub Release → production 部署。无需本机 Docker；普通 push 不更新线上。

## GitHub 配置

仓库 Secrets：`DEPLOY_HOST`、`DEPLOY_USER`、`DEPLOY_PORT`、`DEPLOY_SSH_KEY`、`DEPLOY_KNOWN_HOSTS`。registry 登录使用工作流的 `GITHUB_TOKEN`，不保存到服务器。production 环境如果配置了人工审批，部署仍会等待审批。

仅支持已有的 Compose 项目；服务器需要 Python 3 和支持 `up --wait` 的 Docker Compose v2。进京/qnq 镜像构建为 linux/amd64，qnq 现有 zsign 是 x86-64 二进制。PerPay 保留多架构发布。

## 更新边界

从现有容器 Compose labels 找到服务器原配置，将其解析为绝对路径配置；仅替换应用镜像、删除应用构建项、关闭隐式拉取。原 Compose 文件、.env、端口、环境变量、挂载、域名、Nginx 与证书不改。不同步源码或业务文件，不执行 install-server.sh、compose down、volume prune。

部署只接受 digest，并验证镜像 revision 与 tag commit 一致。服务器锁串行化更新；记录成功版本，拒绝自动降级到更旧 tag。解析后的配置可能含密钥，仅保存到服务器项目工作目录的 `.auto-deploy/`（目录 0700、文件 0600），不上传 GitHub。

HTTP 检查：进京 `/health`；qnq `/api/health`；PerPay `/healthz`。进京/qnq 更新失败恢复旧容器的实际 image ID。Compose 重建会短暂中断服务，本方案不是零停机部署。

PerPay 更新前使用现有 backup 容器备份，备份成功后停止 backup/app，更新当前运行的伴生服务，并保留既有停止宽限时间。数据库迁移后不自动降级镜像或恢复数据库；失败时保留备份与配置，人工处理。长维护可能超过 CI 的 90 分钟限时，工作流失败不代表远端更新已被撤销。

## 发布

先将代码与工作流合并到 main，再创建未使用过的稳定 tag 并推送：

```bash
git tag v1.2.3
git push origin v1.2.3
```

进京/qnq tag 必须来自 main。PerPay tag 还需匹配 package.json 的版本。不要移动已发布 tag。失败可在 Actions 重跑；未通过发布检查不会部署。自动部署不为原本不存在的服务做首次安装。

本地部署逻辑检查：`python3 scripts/ci/test_deploy.py`。

本 fork 发布镜像使用 `ghcr.io/cpc0101/perpay`，原服务器 Compose 和官方更新器的上游配置保持不变；新镜像仅由本工作流部署。发布验收与部署使用仓库 GITHUB_TOKEN 访问 GHCR，无需将个人镜像公开。
