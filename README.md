# 热榜一划

**划一下，表个态。投完看观点从哪来。**

[打开可操作演示](https://zhoufang1217.github.io/hotlist-swipe/) · [项目介绍](INTRO.md) · [产品说明计划书](PRD.md) · [部署文档](DEPLOY.md)

知乎黑客松 S3「AI × 知识与探索」作品。热榜一划把知乎热点做成一叠卡，让你先判断一条具体观点，再去看知乎上有哪些不同的回答。

- **刷到一个看点。** 服务端读取知乎热榜和同题回答。有可核验的精选评论时，知乎直答把评论提炼成一句能判断的观点。
- **用手势表态。** 左滑赞同，右滑反对，上滑跳过。鼠标、触屏和方向键都能操作。表态后刘看山给出确认反馈。
- **回知乎看依据。** 投后可以打开原问题、相关回答和用于归纳的评论摘录。当前表态只保存在当前浏览器。

GitHub Pages 展示的是标明出处的固定演示牌组。运行后端并配置知乎开放平台凭证后，可以读取账号额度内的实时热榜。遇到限免用完等情况时，公网页面会回到明确标注的演示内容。

## 本地运行

需要 Python 3.9 或更新版本。无需安装第三方 Python 包。

```bash
python3 server.py --port 8848
```

打开 [本地演示](http://127.0.0.1:8848/prototype/?preview=1)。使用真实热榜时，从本机链接 `/prototype/?connect=1` 输入已有的知乎 Access Secret，或在启动前配置 `ZHIHU_ACCESS_SECRET`。浏览器录入的凭证仅保留于本机服务进程中。

## 来源

- 产品灵感来自知乎用户「诗人丶乂」的[原始想法](https://www.zhihu.com/pin/2111137503365408360)。
- 线上内容接入知乎开放平台的[热榜](https://developer.zhihu.com/docs?key=hot_list)、[知乎搜索](https://developer.zhihu.com/docs?key=zhihu_search)与[知乎直答](https://developer.zhihu.com/docs?key=zhida)。固定演示里每条观点附有知乎原文入口。
- 刘看山反馈动效参考知乎黑客松提供的官方形象。形象权益归权利人所有，项目用图按赛事授权范围使用。[赛事指南](https://hackathon-s3.event.zhihu.com/)
