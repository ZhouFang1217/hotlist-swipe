"use strict";

// Source snapshots for the five demo cards. Keep images linked to their own content page.
const questionSources = {
  dishwasher: {
    title: "洗碗机真的有买的必要吗？",
    url: "https://www.zhihu.com/question/460686191",
    metrics: "历史快照 · 约 124 万浏览 · 366 个回答",
    summary: "提问者正在装修，厨房空间不大，想了解装洗碗机是否值得。这个问题下的讨论涉及厨房改造、做饭频率和实际清洗体验。",
    image: {
      url: "https://pica.zhimg.com/50/v2-6890f215ad7f10dbf47236df407dd714_720w.jpg?source=2c26e567",
      source: "https://www.zhihu.com/question/36560129/answer/3541717012",
      alt: "知乎洗碗机使用回答展示的一组餐具",
      label: "相关知乎回答配图",
      credit: "配图出处 · 相关知乎回答 ↗"
    }
  },
  "ai-label": {
    title: "如何评价知乎要求标注 AI 生成内容？",
    url: "https://www.zhihu.com/question/604209082",
    metrics: "题意译写 · 内容快照",
    summary: "围绕知乎对 AI 生成内容的标注要求，讨论直接发布生成内容和将 AI 用作写作辅助时如何标明来源。",
    image: {
      url: "https://pic3.zhimg.com/v2-49ec703bf0c9de6b5a7f6e64ac8b2220_1440w.jpg",
      source: "https://zhuanlan.zhihu.com/p/1913521187239212071",
      alt: "知乎文章里的 AI 生成内容显式标识示例",
      label: "相关知乎专栏配图",
      credit: "配图出处 · AI 生成内容标识解读 ↗"
    }
  },
  "late-trains": {
    title: "为何我国的地铁不能延长运营时间至凌晨零点之后？",
    url: "https://www.zhihu.com/question/319757835",
    metrics: "题意译写 · 161 个回答（快照）",
    summary: "讨论地铁延时运营涉及的夜间客流、成本和检修时段。同题回答还提到了上海部分线路的周末延时安排。"
  },
  pets: {
    title: "如何看待深圳只有指定的宠物友好公园允许携犬入园？",
    url: "https://www.zhihu.com/question/7366342578",
    metrics: "题意译写 · 内容快照",
    summary: "这道知乎问题讨论深圳公园的携犬入园规则，以及划出宠物友好空间能否兼顾居民、宠物和公共安全。",
    image: {
      url: "https://pic3.zhimg.com/v2-9ee7e8391b3d6575537149352da39a34_1440w.jpg",
      source: "https://zhuanlan.zhihu.com/p/1977372702215016728",
      alt: "知乎专栏配图，北京城市绿心森林公园",
      label: "相关知乎专栏配图",
      credit: "配图出处 · 京事宝（北京公园）↗"
    }
  },
  workweek: {
    title: "英国部分企业试行四天工作制且不降薪，会带来哪些影响？",
    url: "https://www.zhihu.com/question/536293549",
    metrics: "题意译写 · 43 个回答（快照）",
    summary: "以英国部分企业试行四天工作制为例，讨论薪资保持不变时，工时缩短如何影响生产效率、招聘和员工生活。"
  }
};
