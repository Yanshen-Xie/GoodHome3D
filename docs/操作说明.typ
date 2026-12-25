// “好房子”三维可视化系统 操作说明（Typst 源文件）
// 生成 PDF：/data0/xieyanshen/tools/typst/typst compile --root . --pdf-standard a-2b docs/操作说明.typ release/操作说明.pdf

// 字体按平台回退：Linux/macOS 优先 Noto CJK，macOS 退到 PingFang/Songti，Windows 退到微软雅黑/宋体。
// Typst 会使用列表里第一个存在的字体，缺失时不会报错也不会出现方块字。
#let serif = ("Noto Serif CJK SC", "Source Han Serif SC", "Songti SC", "SimSun", "Noto Serif SC")
#let sans = ("Noto Sans CJK SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", "Noto Sans SC")

#set document(title: "“好房子”三维可视化系统 操作说明")
#set text(font: serif, size: 10.5pt, lang: "zh", region: "cn")
#set par(justify: true, leading: 0.9em, spacing: 0.9em)
#set page(paper: "a4", margin: (x: 2.3cm, y: 2.2cm), footer: context align(center)[#text(size: 9pt)[#counter(page).display()]])
#set heading(numbering: (..nums) => {
  let n = nums.pos()
  if n.len() == 1 { numbering("一、", ..n) } else { numbering("1.1", ..n) }
})
#show heading: it => {
  set text(font: sans, weight: "bold", size: if it.level == 1 { 14pt } else { 11.5pt })
  block(above: if it.level == 1 { 1.5em } else { 1.1em }, below: 0.8em, sticky: true)[#if it.numbering != none { counter(heading).display(it.numbering); if it.level > 1 { h(0.5em) } }#it.body]
}
#set enum(numbering: "1.", indent: 0.5em)
#show table.cell.where(y: 0): set text(font: sans, weight: "bold")
#set table(stroke: (x, y) => (top: if y <= 1 { 0.8pt } else { 0pt }, bottom: 0.8pt), inset: (x: 6pt, y: 5pt))
#let b(t) = text(font: sans, weight: "bold")[#t]
#let fig(file) = align(center)[#image("screenshots/" + file, width: 88%)]

#align(center)[#text(font: sans, weight: "bold", size: 18pt)[“好房子”三维可视化系统 操作说明]]
#v(0.8em)

= 打开系统

+ 把 #b[好房子三维可视化系统.html] 复制到自己的电脑上（文件约 12.7 MB / 12.1 MiB）。
+ 双击该文件，用 Chrome 或 Edge 浏览器打开。如果被其他程序打开，右键文件，选择“打开方式”，再选 Microsoft Edge 或 Google Chrome。
+ 打开后先显示加载进度条，约 2～3 秒后进入主界面。

系统不需要联网，也不需要安装任何软件。每演示完一类功能后，可点击右上角 #b[↺ 恢复初始状态] 按钮（或按 F5 刷新页面），一键结束全部演示并恢复设备、门窗、时间天气、室内环境、人物与视角到启动初始状态。

= 界面组成

#fig("01_overview.jpg")

#table(
  columns: (22%, 78%),
  table.header[区域][作用],
  [顶部标签页], [总览、安全耐久、健康舒适、绿色低碳、智慧便捷、分层查看，点击切换功能页],
  [右上角], [楼层切换（整栋、一层、二层），#b[↺ 恢复初始状态] 按钮，#b[📊 数据大屏] 按钮，实时帧率],
  [左侧功能面板], [采用浅色磨砂玻璃悬浮卡片，按内容自适应高度并支持左上角一键 #b[收起 ◂] 扩大 3D 视野；板块内部按顶部紧凑子页签拆分，长说明收进 #b[? 说明] 折叠按钮，安全/智慧日志收在底部可展开条中],
  [右侧信息卡片], [点击场景中的物体后出现，显示名称、功能、状态、维护信息和实时数据，设备可以直接开关、调节],
  [左下角视点胶囊], [常用 4 视角（整体鸟瞰、一层俯视、二层俯视、客厅）+ #b[更多视角 ▾] 弹出菜单（入户、厨房、老人房、楼梯电梯、主卧、起居室、屋顶光伏），以及 #b[角色漫游] 按钮],
  [底部时间胶囊], [时间滑块、播放 / 暂停、播放速度、节气（夏至、春分、秋分、冬至）、天气（晴、多云、雨）与太阳方位角徽章；界面支持网页全屏与非全屏窗口随意拉伸自适应],
)

= 基本操作

== 鼠标

#table(
  columns: (30%, 70%),
  table.header[操作][效果],
  [左键拖动], [旋转视角],
  [右键拖动], [平移视角],
  [滚轮], [放大、缩小],
  [左键单击物体], [选中物体，右侧显示信息卡片，物体周围出现黄色框],
  [左键双击物体], [镜头飞到该物体附近],
  [单击空白处或卡片右上角 ×], [取消选中],
)

== 楼层切换

房子有两层。点击右上角 #b[一层]，只显示一层（二层和屋顶被“切掉”）；点击 #b[二层]，显示到二层（屋顶被切掉）；点击 #b[整栋] 恢复完整房屋。左下角的“一层俯视”“二层俯视”会同时切换楼层和视角。

#fig("02_f1_labels.jpg")

== 角色漫游

+ 点左下角 #b[角色漫游]，在门厅控制访客。按 V 切换第三人称跟随和第一人称。
+ WASD 或方向键行走，按住 Shift 奔跑，鼠标拖动或 Q / E 转向。沿楼梯在平台转弯可上下楼；走到一、二层电梯厅口按 T 可一键呼梯、乘观光玻璃家用电梯上下楼（消防联动迫降期间电梯自动停用）。
+ 靠近空闲沙发、扶手椅或餐椅按 F 坐下。再按 F 或移动可起身。坐下后仍可切换视角。
+ 靠近任意房门按 G 随手开关门；按 L 开关当前房间灯光；客厅和二楼起居室按 R 开关电视；有电动窗帘的房间按 C 开合窗帘；靠近老人房床头或一楼卫生间 SOS 按钮按 H 触发求助（保持当前漫游状态与视角），再按 H 取消求助。底部快捷键条实时提示当前可触发动作，按 Esc 退出漫游。

#align(center)[#grid(
  columns: (48%, 48%),
  gutter: 8pt,
  [#image("screenshots/character-walk.jpg", width: 100%) #v(-4pt) #text(size: 8.5pt, fill: luma(90))[第三人称 · 沙发落座]],
  [#image("screenshots/character-view.jpg", width: 100%) #v(-4pt) #text(size: 8.5pt, fill: luma(90))[第一人称 · 坐在沙发看电视]],
)]

== 时间、日期和天气

拖动底部时间滑块可以改变时间，太阳位置、阴影、天空颜色、光伏发电量随之变化；天黑后开着灯的房间，从室外看窗户是亮的。点击 #b[▶ 播放] 让时间自动流逝。天气选“雨”时会下雨，雨水收集系统开始进水。

== 数据大屏

点击右上角 #b[📊 数据大屏]，顶栏、底栏与左右两侧同步切换为现代暗色磨砂玻璃指挥舱：展示“好房子”六维综合评价雷达图（安全、舒适、健康、绿色、智慧、适老，其中舒适与健康采用连续平滑评分）、实时能源三联仪表盘、用电分项饼图、各房间温度柱状图、能源趋势折线图、设备健康环形图、顶部 KPI 条与实时告警列表。再次点击关闭。

#fig("29_dashboard.jpg")

== 显示设置与素材致谢

在 #b[总览] 页切换到 #b[显示设置] 子页签，可以开启房间名称标注（二层视角自动隐藏一层标签不叠穿）、暂停人物走动；如果演示电脑较慢、帧率低于 25，可关闭 #b[高画质]。在 #b[操作指南] 子页签底部可展开查看系统内置的素材来源与许可致谢。

= 各功能页演示方法

== 安全耐久

#fig("10_evac.jpg")

火灾报警与疏散：

+ 点击 #b[模拟厨房起火]，一层厨房灶台出现火焰和烟雾，房屋被剖开以便同时看到两层。
+ 约 1.5 秒后烟感报警，声光报警器闪烁；随后自动切断燃气、解锁门锁、打开疏散门、点亮应急照明，电梯迫降到一层停用。
+ 系统为每位居民计算绕开火源的最短路线（流动的彩色箭头），二楼的人沿楼梯下楼，跑到室外；防火门在厨房无人后自动关闭。
+ 左侧“处置过程记录”按时间显示每一步，数据卡片显示疏散人数和用时。点击 #b[扑灭 / 复位] 恢复正常。

一键呼叫：点击 #b[老人房床头呼叫] 或 #b[卫生间呼叫]，按钮变红闪烁，房间地面红色高亮，离得最近的家属跑去救助并记录响应时间。点击 #b[取消呼叫] 结束。

跌倒检测：点击 #b[模拟老人跌倒]，奶奶倒地，3 秒后传感器判定跌倒并报警，家属赶来扶起。点击 #b[扶起 / 解除] 可提前结束。

入侵检测：点击 #b[模拟夜间入侵]，时间变为晚上 10 点，陌生人从东北角翻越围栏，依次触发红外对射预警、摄像头识别（红框）、投光灯和声光报警，之后陌生人逃离。

安全巡检：点击 #b[一键安全巡检]，逐项检查消防和安全设施，设备上方出现彩色标记（绿色正常、黄色预警、红色故障）。

== 健康舒适

#fig("16_temp2.jpg")

+ 采光与日照：点击 #b[上午 9 点]、#b[正午]、#b[下午 4 点] 等按钮或 #b[播放一天]，观察室内阴影变化；打开 #b[南向外遮阳] 对比遮阳效果；点击 #b[分析各房间日照时长] 生成柱状图（切换到冬至对比更明显）。
+ 自然通风与新风：打开 #b[打开所有窗户]，蓝色粒子表示室外风的流动路径；打开 #b[新风系统]，绿色粒子表示过滤后的新风从天花板送出。点击 #b[方案A]、#b[方案B]、#b[方案C]，在曲线中对比客厅 PM2.5 和 CO₂ 的变化。
+ 温湿度与空气质量分布：点击 #b[温度]、#b[湿度]、#b[PM2.5] 等按钮，地面按颜色显示各房间数值（红高蓝低）并标注数值；用 #b[一层]、#b[二层] 按钮切换楼层。点击 #b[关闭] 取消热力图。
+ 适老无障碍：点击 #b[开始无障碍检查]，轮椅沿“老人房 → 卫生间 → 客厅”移动，路线按通道宽度着色，蓝色圆圈为轮椅回转空间。点击 #b[查看家用电梯] 可查看电梯。

== 绿色低碳

#fig("20_rain.jpg")

+ 进入本页后显示能量流动管线：黄色为光伏发电，绿色为储能充放电，橙色为家庭用电，紫色为充电桩，蓝色为与电网交换，流动越快表示功率越大。
+ 点击 #b[晴天正午]、#b[多云下午]、#b[雨天]、#b[夜晚（电池放电）]，对比发电量和能量流向；#b[播放一天] 可看到完整变化。点击场景中的充电桩可开始给汽车充电。
+ 雨水收集回用：点击 #b[下雨集水演示]，天开始下雨，蓝色流线显示雨水从檐沟、落水管流入地下蓄水池，地面被剖开显示蓄水池水位上升；雨停后打开 #b[庭院喷灌] 可看到用雨水浇灌草地。
+ 左侧图表显示 24 小时发电与用电曲线，以及普通方案与绿色方案的全年对比。

== 智慧便捷

+ 场景模式与双智能电视：先点击 #b[时间设为晚上 8 点]，再依次点击 #b[回家]、#b[离家]、#b[睡眠]、#b[观影]，观察灯光、窗帘、空调、一楼客厅与二楼起居室双智能电视（独立动态画面与背光氛围灯）、门锁的协同变化，底部可展开“运行日志”查看每一步动作。
+ 自动感应：选择 #b[自动感应]，夜间有人进入房间时自动开灯，离开后关灯，走廊灯随人员走动依次亮起。
+ 设备控制：在设备列表中点击任一设备（包括电梯、充电桩），右侧信息卡片可开关或调节。
+ 联动演示：#b[模拟燃气泄漏]（报警、关阀、开窗、开新风）、#b[模拟室外雾霾]（自动关窗、新风净化）、#b[模拟卫生间漏水]（水浸报警、关闭进水总阀）、#b[开窗后下雨]（自动关窗）。每项都有对应的复位按钮。
+ 数字孪生运维：点击 #b[模拟设备故障]，建筑变为半透明，故障设备变红并自动定位；点击 #b[派单维修] 恢复。关闭 #b[运维视图] 开关退出透明显示。

== 分层查看

+ 点击 #b[一层平面]、#b[二层平面]、#b[剖面透视]，或拖动 #b[剖切高度] 滑块，查看房屋内部空间关系。
+ 用各图层开关单独隐藏墙体、门窗、家具、设备或室外环境；打开 #b[地下雨水蓄水池剖切] 查看地下蓄水池。
+ 点击 #b[温度]、#b[湿度] 等按钮查看环境参数分布；点击 #b[一层活动热力]、#b[二层活动热力] 查看一家四口一天的活动热力图，左侧给出高频、低频活动区和布局建议。

== 人物与居住动作

系统里住着一家三口和一位演示用的“陌生人”，全部是写实真人角色模型，每人一套独立模型与配色：

#table(
  columns: (22%, 30%, 48%),
  table.header[人物][外观][活动范围与特点],
  [妈妈], [粉色运动外套、黑色长裤], [覆盖两层，会去厨房备餐、去餐厅坐着吃饭、去客厅看电视、去设备间洗衣服、上楼办公休息],
  [女儿], [浅色短袖、牛仔裤，体型最小], [主要在二层儿童房、起居室和阳台活动，也会下楼去餐厅坐着吃饭],
  [奶奶], [白色衬衫、深色长裤，行动较慢], [只在一层活动，是适老设计的主要服务对象；安全页的跌倒演示由她完成],
  [陌生人], [深色上衣的高个男性], [只在“模拟夜间入侵”演示中出现],
)

+ #b[观察作息]：不操作时，三人会按自己的作息表在房间和楼层之间走动（上下楼梯会自动放慢），到达目的地后切换为站立或坐下。把鼠标移到人身上点一下，信息卡片会显示“当前位置”和“当前活动”。
+ #b[坐下动作]：妈妈、女儿、奶奶到餐厅吃饭时会真的坐到四把餐椅的其中一把上，面朝餐桌；其余地点为站立待机。
+ #b[跌倒与扶起]：在“安全耐久”页点击 #b[模拟老人跌倒]，奶奶会播放真实的跌倒动画倒地不起；约 3 秒后毫米波雷达判定跌倒并报警，家人从所在位置赶来后播放起身动画把老人扶起。
+ #b[火灾疏散]：点 #b[模拟厨房起火] 后，三人会跑向最近的安全出口，疏散人数在左侧面板实时更新。
+ #b[夜间入侵]：点 #b[模拟夜间入侵]，陌生人从室外进入，触发入侵布防演示。

> 说明：Mixamo 的角色库里没有专门的儿童与老人模型，因此女儿与奶奶是用成年角色按比例缩放（0.72 / 0.92）配合服装区分来表现；动作库也没有烹饪类动作，所以“做饭”以“在厨房备餐”的站立姿态呈现。这一点在报告与素材来源里如实记录。

= 常见问题

#table(
  columns: (32%, 68%),
  table.header[问题][处理方法],
  [双击后用记事本等程序打开], [右键文件，“打开方式”选择 Edge 或 Chrome],
  [一直停在加载界面或黑屏], [换用最新版 Chrome 或 Edge；确认浏览器没有关闭硬件加速（设置 → 系统 → 使用图形加速）],
  [画面卡顿], [在总览页关闭“高画质”，或缩小浏览器窗口],
  [演示后场景状态混乱], [点击右上角“↺ 恢复初始状态”按钮（或各功能的复位按钮 / 按 F5 刷新）即可完整还原],
  [看不到房屋内部], [点击右上角“一层”或“二层”，或左下角“一层俯视”],
  [看不到数据大屏以外的面板], [再点一次“📊 数据大屏”关闭大屏],
)

= 素材来源与许可声明

本系统建筑主体、分房间壁纸与艺术漆程序化纹理、OBJ 坐便器（`toilet.obj`，由自写 OBJ/MTL 解析器加载）以及厨房双开门冰箱、一二层适老悬空洗手台、防滑浴缸、滚筒洗烘机均为自建资产；四位人物的写实角色模型与站立/行走/跑步/坐下/跌倒/起身六段动作来自 Mixamo（Adobe 免费动作库），经 Blender 统一骨骼名、转 GLB 并做 `meshopt` 压缩。其余写实三维家具均按 CC-BY-4.0 与 CC0 许可接入，并经 Blender 规范化校准尺寸与 WebP 压缩处理：

#table(
  columns: (28%, 46%, 26%),
  table.header[许可类型][模型名称与原作者][来源平台],
  [CC-BY-4.0（署名）], [Modern Sofa（3dimentionalben）、Ikea idanas single bed（ditovirnantio）、Modern double bed（Jack John）、Chelsea bed with storage（BertO）、Single Bed（demagdev）、TV Stand（Blaž Mraz）], [Sketchfab],
  [CC0（公共领域）], [室内模型：Coffee Table Round 01（Ulan Cabanilla）、Modern Arm Chair 01（Vibrant Nordic）、Dining Table（Aron Łyczek）、Wooden Table 02（Serhii Khromov）、Wooden Display Shelves 01 / Hanging Picture Frame 02 / Dining Chair 02（James Ray Cock）、Book Encyclopedia Set 01（John Malcolm）、Potted Plant 01 & 02（Rico Cilliers）、Fancy Picture Frame 01 & 02（Rob Tuytel & Rico Cilliers）、Modern Wooden Cabinet（Patrik Pangerl）、Pot Enamel 01（Kuutti Siitonen）、Tea Set 01（James Ray Cock, Rico Cilliers & Jurita Burger）；HDRI 环境光：Kloofendal 48d Partly Cloudy（Greg Zaal）；建筑 PBR+ORM 贴图：Stone Tile Wall / Granite Tile / Herringbone Concrete Tile（Charlotte Baglioni）、White Stucco（Amal Kumar）、Grey Roof 01 / Marble 01 / Floor Tiles 08（Rob Tuytel）、Wooden Planks / Laminate Floor 02（Dario Barresi & Charlotte Baglioni）], [Poly Haven],
  [Mixamo 使用条款], [写实角色 mom / girl / grandma / intruder，动作 Standing Idle、Walking、Running、Sitting Idle、Falling Down、Standing Up（Adobe Mixamo，经 Blender 转 GLB、统一骨骼名，保 UV 减面至单角色约 3 万面、贴图 512 WebP 并做 meshopt 压缩）], [#link("https://www.mixamo.com/")[Adobe Mixamo]],
)
