# 小手机前端素材包（已确定版，直接照做）

先看 full-screen-preview.png（整屏效果）和 christmas-demo.png（圣诞弹出演示），再按 SPEC.md 的尺寸做前端。不要重新设计，不要换风格。

## 素材清单
- background-plaid.png 粉白格子背景 1008×2224，铺满
- icons/ 7个透明图标 512×512：wechat微信 forum论坛 photos相片 camera照相机 phone电话 music音乐 dispatch派单
  - 显示 210×210（基准1008宽），4列网格，位置见 SPEC.md；图标无字，标签在图标下方
  - 吉祥物是灰色贵宾（萌萌），动作各不同；不要企鹅（版权），不要满幅大头
- ai-float-pixel-girl-soft.png AI悬浮按钮 512透明，灰粉像素女孩，显示190×190，右下 right36 bottom180，可拖拽
- status-bar-dog-kick.png 状态栏整条参考 1008×110：左时间，中间小狗踢白色足球，右信号/WiFi/电量，尺寸已调小
- status-dog-kick-white-ball.png 状态栏中间小狗踢白球透明素材
  - 动画：狗和球拆两层，球单独一直滚动旋转 rotate360 1.2s linear infinite + 左右8px往返，狗小幅上下颠，不要整图转
  - 参考 status-dog-kick-rolling.gif
- christmas/ 6个圣诞小标识透明256：santa-hat tree candy stocking snowman gift
  - 点击按钮随机弹出1个：图标角标105×105贴右上角，AI按钮上方130-170，scale弹出动画后淡出

## 风格红线
- 低饱和灰粉，不要太粉太艳，不要土，不要宝宝Q版满幅，不要裁切长方形
- 图标小、留白多，参照整屏预览比例
