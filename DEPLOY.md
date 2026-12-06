# 部署热榜一划

## 公网演示

仓库根目录可直接作为 GitHub Pages 发布源。入口跳转到 `prototype/`，读取同目录的固定演示牌组。静态站不需要 API 凭证；每个浏览器保存自己的表态记录。

## Python 服务

用 Dockerfile 构建，容器默认监听 `0.0.0.0:8080`，健康检查路径为 `/healthz`。也可用 Python 3.9+ 启动，部署时设置 `APP_ENV=production` 和服务端口。

```bash
docker build -t hotlist-swipe .
docker run --rm -p 8080:8080 hotlist-swipe
```

实时热榜凭证通过宿主平台的环境变量 `ZHIHU_ACCESS_SECRET` 注入。生产模式关闭浏览器录入接口。缺少凭证、限免余额不足或知乎接口暂时失败时，仍可操作明确标注的固定演示牌组。需要限制访问域名时设置逗号分隔的 `PUBLIC_HOSTS`。

## 腾讯云 CloudBase

先在控制台确认当前账号有免费体验环境及普通容器型云托管权限。账号获免费体验版时，每月有 3,000 个资源点，计算、流量等共享。用量可在控制台「套餐用量」页查看。 [官方计费说明](https://cloud.tencent.com/document/product/876/127357)

在云托管中选择容器部署并指定仓库根目录的 Dockerfile。端口设为 `8080`，最小实例数设为 `0`，最大实例数设为 `1`，启用公网访问。也可在完成云开发 CLI 登录和环境选择后执行：

```bash
tcb cloudrun deploy -e <环境ID> -s hotlist-swipe --port 8080 \
  --min-num 0 --max-num 1 --open-access-types PUBLIC --wait
```

部署后访问 `/healthz` 和 `/prototype/`，并从匿名窗口确认手势、原文地址和额度不足时的演示状态。CloudBase 免费默认域名面向开发测试，浏览器直访可能显示确认页。正式生产域名按平台要求配置。 [云托管命令](https://docs.cloudbase.net/cli-v1/cloudrun/deploy) · [默认域名限制](https://docs.cloudbase.net/service/alias)
