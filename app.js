/* 本地优先的 Langflow 风格酒馆创作工作台。 */
const STORAGE='tavern-workbench:state:v2';
const PROJECTS_KEY='free-studio:projects:v1';
const PROJECT_ROOT=window.WORKBENCH_PROJECT_ROOT||'./projects';
const PROJECTS=[
  {id:'ruins',title:'示例角色卡 · 手机版',kind:'card',role:'独立角色卡 / 手机视角',cardPath:PROJECT_ROOT+'/st-card/dist/example-phone.json',scope:'example_phone',novelId:''},
  {id:'signal',title:'示例主剧情卡',kind:'card',role:'独立主剧情卡',cardPath:PROJECT_ROOT+'/st-card/dist/example-main.json',scope:'example_main'},
  {id:'phone_preset',title:'示例 · 手机对话预设',kind:'preset',role:'独立模型预设资产',cardPath:PROJECT_ROOT+'/st-card/dist/preset-phone.json',scope:'phone_preset'},
  {id:'source_project',title:'TavernWeave · 源项目示例',kind:'source',role:'独立卡片工程源文件',cardPath:PROJECT_ROOT+'/st-card/card.json',scope:'tavernweave_source'},
  {id:'shared_workbench',title:'共享工作台',kind:'shared',role:'共享导入、识别、路由和 LangFlow 运行能力',scope:'shared'},
  {id:'template',title:'通用酒馆模板',kind:'template',role:'空白可复用模板',scope:'template'}
];
const NODE_TYPES=['剧情正文','手机对话','文风预设','世界书条目','人物卡','世界书','世界书导出','角色卡 v2','TavernWeave 卡片项目','模型预设','预设 / Harness','正则脚本','MVU Runtime','MVU Regex Kit','Tavern Helper JS','前端组件','事件脚本','问候语','音色清单','图片资源','视频资源','音频资源','手机运行','共享导入链路','资产类型识别','卡片资产路由','酒馆导出','草稿'];
const TAVERN_NODE_GROUPS=[
  {label:'文本',items:[
    {id:'storyText',title:'剧情正文',type:'剧情正文',icon:'文',role:'编写章节正文、场景推进和玩家可选分支。',details:['章节','场景','知情边界'],instruction:'按当前章节目标写正文，保留主角的玩家控制边界。'},
    {id:'phoneChat',title:'手机对话',type:'手机对话',icon:'聊',role:'编写自然短消息、会话和手机内的角色互动。',details:['会话','短消息','角色名音色标记'],instruction:'写自然短消息，保持角色名音色标记，不替玩家决定主角回复。'},
    {id:'stylePreset',title:'文风预设',type:'文风预设',icon:'风',role:'保存正文与手机双轨使用的文风约束。',details:['冷灰','悬疑恐怖','感官优先'],instruction:'只提供文风约束，不直接替剧情节点推进故事。'},
    {id:'worldEntry',title:'世界书条目',type:'世界书条目',icon:'条',role:'编辑一条可触发的世界书内容和角色知情边界。',details:['关键词','触发条件','角色知情边界'],instruction:'把这段内容整理成可触发的世界书条目。'}
  ]},
  {label:'脚本',submenu:true,items:[
    {id:'regexScript',title:'正则脚本',type:'正则脚本',icon:'正',role:'维护手机气泡、语音、系统弹窗等输出格式的正则规则。',details:['匹配表达式','替换模板','运行顺序'],instruction:'只处理展示格式，不改动正文事实。'},
    {id:'uiScript',title:'前端组件',type:'前端组件',icon:'UI',role:'维护手机界面页面、图标、相册、动效和交互脚本。',details:['页面','图标','动效'],instruction:'复核图标重心、白边、裁切和窄屏显示。'},
    {id:'eventScript',title:'事件脚本',type:'事件脚本',icon:'事',role:'维护酒馆事件、节点切换和状态变量脚本。',details:['事件','变量','节点切换'],instruction:'把触发条件和状态变化写成可复用的事件脚本。'}
  ]},
  {label:'酒馆资料',items:[
    {id:'characterCard',title:'人物卡',type:'人物卡',icon:'人',role:'维护酒馆角色卡中的身份、性格、说话方式和开场。',details:['角色身份','说话方式','开场消息'],instruction:'只写已确定的人物事实，不替玩家写主角的行动。'},
    {id:'worldbook',title:'世界书',type:'世界书',icon:'书',role:'组织世界观、怪物、封锁区、规则和主持条目。',details:['条目','关键词','变量'],instruction:'把内容拆成可维护的世界书条目，保持角色知情边界。'},
    {id:'modelPreset',title:'模型预设',type:'模型预设',icon:'模',role:'保存模型来源、预设参数和上下文拼接规则。',details:['模型来源','温度','上下文长度'],instruction:'把上游内容编译成一次可复现的模型输入。',configKind:'model',config:{provider:'cindy',model:'host-selected',baseUrl:'',temperature:0.7,maxTokens:4096,context:16000}},
  ]},
  {label:'媒体资源',items:[
    {id:'imageAsset',title:'图片资源',type:'图片资源',icon:'图',role:'管理角色立绘、怪物、封锁区、图标和相册素材。',details:['提示词','尺寸','资源命名'],instruction:'输出可执行的图片提示词和资产清单，不虚构已经生成的图片。',configKind:'images',config:{provider:'cindy',model:'image-current',size:'2K',aspect:'1:1',count:1}},
    {id:'videoAsset',title:'视频资源',type:'视频资源',icon:'影',role:'管理开场动画、剧情分镜、转场视频和配乐台词。',details:['分镜','台词','时长','配乐'],instruction:'输出分镜、台词、配乐、时长和画面节奏约束。',configKind:'video',config:{provider:'cindy',model:'video-current',aspect:'16:9',duration:20,music:'需要配乐'}},
    {id:'audioAsset',title:'音频资源',type:'音频资源',icon:'音',role:'管理角色音色、对白音频和配乐文件。',details:['角色名','音色 ID','配乐'],instruction:'按角色名管理音色和音频，不把错误的音色 ID 写入正式配置。'}
  ]},
  {label:'运行与导出',items:[
    {id:'phoneRuntime',title:'手机运行',type:'手机运行',icon:'跑',role:'预览会话、通讯录、朋友圈、论坛、相册和语音标记。',details:['会话','通讯录','朋友圈','相册'],instruction:'把当前配置投影到可操作的手机界面，消息保持自然短。'},
    {id:'tavernExport',title:'酒馆导出',type:'酒馆导出',icon:'出',role:'把角色卡、世界书、正则和内嵌前端编译成酒馆导出物。',details:['角色卡 JSON','世界书','正则','内嵌脚本'],instruction:'只有通过检查的内容才写入酒馆导出物。'}
  ]},
  {label:'卡片工程与共享能力',items:[
    {id:'cardProject',title:'TavernWeave 卡片项目',type:'TavernWeave 卡片项目',icon:'卡',role:'保留 card.json 的工程边界、组件清单、世界书引用和导出目标。',details:['projectFormat','卡片范围','组件清单','导出目标'],instruction:'只在当前卡片工作区内编排，不把另一张卡的内容并入本卡。'},
    {id:'charaCardV2',title:'角色卡 v2',type:'角色卡 v2',icon:'人',role:'识别并编辑 SillyTavern chara_card_v2 的 data、扩展和开场消息。',details:['spec','data','extensions','greetings'],instruction:'导入后保留原卡名称和扩展字段，内容归属当前卡片。'},
    {id:'worldbookExport',title:'世界书导出',type:'世界书导出',icon:'书',role:'识别 character_book、entries 和独立世界书导出文件。',details:['entries','关键词','顺序','导出文件'],instruction:'世界书独立维护，按卡片范围连接到提示词拼接。'},
    {id:'presetHarness',title:'预设 / Harness',type:'预设 / Harness',icon:'预',role:'管理提示词预设、采样参数和上下文拼接顺序。',details:['模型参数','提示词顺序','上下文长度'],instruction:'只保留可复现参数，不保存 API Key。'},
    {id:'mvuRuntime',title:'MVU Runtime',type:'MVU Runtime',icon:'变',role:'识别卡片中的 MVU 变量运行时与脚本入口。',details:['变量','运行时','脚本入口'],instruction:'把 MVU 运行时作为当前卡片的运行依赖，不跨卡复制。'},
    {id:'mvuRegexKit',title:'MVU Regex Kit',type:'MVU Regex Kit',icon:'正',role:'识别 MVU 正则套件和显示层规则集合。',details:['kit id','显示占位','历史隐藏'],instruction:'把套件作为正则层资产管理，保留原文件关系。'},
    {id:'tavernHelperJs',title:'Tavern Helper JS',type:'Tavern Helper JS',icon:'JS',role:'识别酒馆助手 / JS-Slash-Runner 脚本和事件入口。',details:['脚本 id','事件','启用状态'],instruction:'只执行明确允许的脚本，先显示来源和启用状态。'},
    {id:'greetings',title:'问候语',type:'问候语',icon:'首',role:'识别 greetings、first_mes 和默认开场文件。',details:['默认开场','分支开场','文件引用'],instruction:'问候语属于当前卡片，单独编辑后再接剧情运行。'},
    {id:'voiceManifest',title:'音色清单',type:'音色清单',icon:'音',role:'识别角色名、音色 ID 和 manifest，不把错误 ID 写回卡片。',details:['角色名','音色 ID','manifest','待配置'],instruction:'音色标记使用角色名，缺少 ID 时明确标记待配置。'},
    {id:'sharedImport',title:'共享导入链路',type:'共享导入链路',icon:'入',role:'只在共享工作台提供 Discord 拖入、解压、识别、路由和 LangFlow 运行。',details:['拖入','自动识别','卡片路由','LangFlow'],instruction:'共享导入能力只保留一份，导入结果必须选择目标卡片。'},
    {id:'assetClassifier',title:'资产类型识别',type:'资产类型识别',icon:'分',role:'将文件识别为卡片、世界书、预设、正则、脚本、媒体或共享资料。',details:['文件名','内容探针','来源卡片','目标节点'],instruction:'先识别类型和来源，再创建当前卡片节点。'},
    {id:'cardRouter',title:'卡片资产路由',type:'卡片资产路由',icon:'路',role:'把导入资产送入选定卡片的目标节点，阻止跨卡自动合并。',details:['目标卡片','目标节点','路由记录'],instruction:'没有明确目标卡片时先停在共享工作台，不自动写入任意卡片。'}
  ]}
];
const TAVERN_NODE_DEFS=Object.fromEntries(TAVERN_NODE_GROUPS.flatMap(g=>g.items).map(x=>[x.id,x]));
let contextState={x:0,y:0,nodeId:null};
const requestedProject=new URLSearchParams(location.search).get('project');
const SHARED_TARGET_KEY='free-studio:shared-target:v1';
let activeProject=PROJECTS.some(p=>p.id===requestedProject)?requestedProject:(localStorage.getItem(PROJECTS_KEY+':active')||'ruins');
let sharedTargetProject=PROJECTS.some(p=>p.id===localStorage.getItem(SHARED_TARGET_KEY)&&['card','source','preset'].includes(p.kind))?localStorage.getItem(SHARED_TARGET_KEY):'ruins';
const BRIDGE='/api';
const OPENNOVELWRITER_BASE='http://127.0.0.1:3001/editor/';
const clone=v=>JSON.parse(JSON.stringify(v));
const $=q=>document.querySelector(q), $$=q=>[...document.querySelectorAll(q)];
const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=p=>p+'-'+(window.crypto&&crypto.randomUUID?crypto.randomUUID():Math.random().toString(36).slice(2)+Date.now());
const seed={version:2,title:'通用酒馆模板',nodes:[
{id:'story',icon:'✦',title:'剧情创作',type:'模型节点',status:'active',x:50,y:54,role:'从任务生成剧情草稿、场景推进和待确认选择。',source:'本地模型接口（待配置）',details:['本轮任务','章节目标','输出剧情草稿','保留玩家选择'],body:'主角进入一处封锁区域。同伴在入口汇合，环境出现第一处异常，但暂时不解释原因。',instruction:'先写本轮剧情，再把确定发生的事实交给下游节点。'},
{id:'style',icon:'文',title:'文风素材',type:'参考节点',status:'active',x:280,y:54,role:'给剧情节点提供冷灰、悬疑恐怖和感官优先的写作约束。',source:'本地文风参考（未绑定）',details:['第三人称限知','感官优先','异常渗透','禁止替角色下结论'],body:'引用本地文风文件。剧情创作节点每轮读取当前启用的文风片段。',instruction:'只提供写作约束，不替剧情节点生成故事。'},
{id:'ghost',icon:'怪',title:'怪物世界书',type:'世界资料',status:'active',x:510,y:54,role:'按场景关键词提供怪物形态、触发条件、禁忌和解除路径。',source:'本地怪物资料（未绑定）',details:['场景关键词','局部感官','触发条件','解除路径'],body:'只在当前剧情命中场景关键词时提供条目，不把未出现的怪物提前写入剧情。',instruction:'只返回命中的怪物条目，保持角色知情边界。'},
{id:'model',icon:'模',title:'模型与预设',type:'配置节点',status:'ready',x:740,y:54,role:'保存本地模型或 OpenAI 兼容接口的配置和生成预设。',source:'Cindy Host / CC Switch 本机代理 · 不保存密钥到项目 JSON',details:['模型来源','模型名称','温度','上下文长度'],body:'选择 Cindy 或 CC Switch 的模型路由。这里只保存非敏感配置，真正调用由本地桥执行。',instruction:'把上游节点编译成一次可复现的模型输入。',config:{provider:'cindy',model:'host-selected',baseUrl:'',temperature:0.7,maxTokens:4096,context:16000}},
{id:'characters',icon:'人',title:'人物卡生成',type:'生成节点',status:'ready',x:50,y:276,role:'把剧情中的人物线索整理成角色档案、说话方式和酒馆角色卡。',source:'本地角色生成脚本（可选接入）',details:['角色身份','关系与知情边界','说话方式','玩家控制边界'],body:'在这里维护当前故事的主要角色、关系和知情边界。',instruction:'人物卡只写已确定的人物事实，不替玩家写主角的行动。'},
{id:'worldbook',icon:'书',title:'世界书生成',type:'生成节点',status:'ready',x:280,y:276,role:'把剧情设定拆成世界观、人物、封锁区、规则和主持条目。',source:'本地世界书脚本（可选接入）',details:['条目职责','触发关键词','角色知情边界','变量规则'],body:'当前世界书包含文风约束、地点规则、怪物资料、节点控制和自然短消息规则。',instruction:'把输入整理成可触发、可维护的世界书条目。'},
{id:'images',icon:'图',title:'图片生成',type:'媒体节点',status:'ready',x:510,y:276,role:'生成角色立绘、怪物、封锁区、图标和相册素材。',source:'Cindy / CC Switch 图片模型 · 本地桥执行',details:['模型来源','尺寸与比例','生成数量','图标安全区'],body:'图片资产进入资源池，再由手机、相册和场景节点引用。',instruction:'输出可执行的图片提示词和资产清单，不虚构生成结果。',config:{provider:'cindy',model:'image-current',size:'2K',aspect:'1:1',count:1}},
{id:'video',icon:'影',title:'视频生成',type:'媒体节点',status:'ready',x:740,y:276,role:'生成开场动画或节点转场视频。',source:'Cindy / CC Switch 视频模型 · 本地桥执行',details:['模型来源','画幅与时长','配乐','台词'],body:'当前项目已有开场视频资源。选择模型后可由本地桥提交生成任务。',instruction:'根据剧情节点生成分镜、台词、配乐和时长约束。',config:{provider:'cindy',model:'video-current',aspect:'16:9',duration:20,music:'需要配乐'}},
{id:'ui',icon:'UI',title:'手机 UI 细节',type:'界面节点',status:'active',x:50,y:510,role:'集中管理手机外壳、图标、排版、动效和交互细节。',source:'本地手机前端（可选接入）',details:['图标重心','圆角背景','状态栏','转场动效','窄屏布局'],body:'图标、页面显示、白边、裁切和对齐都在这里复核，不散落到剧情节点。',instruction:'任何图标都要复核居中、重心、白边、裁切和完整显示。'},
{id:'album',icon:'相',title:'相册与照片',type:'界面节点',status:'active',x:280,y:510,role:'管理照片来源、拍摄时间、地点、分类和解锁条件。',source:'本地相册脚本（可选接入）',details:['拍摄时间','地点','内容分类','节点解锁','照片详情'],body:'相册按拍摄时间和地点组织。照片分为现实记录、任务现场、梦境和封锁区记录。',instruction:'按拍摄时间倒序显示，同时保留地点和主角视角的照片说明。'},
{id:'runtime',icon:'跑',title:'手机运行',type:'运行节点',status:'active',x:510,y:510,role:'把消息、状态、相册、语音和节点投影到可操作的手机界面。',source:'本地手机脚本（可选接入）',details:['会话','通讯录','朋友圈','语音','节点切换'],body:'当前手机保留自然短消息、会话、通讯录、朋友圈、论坛、相册和节点投影。',instruction:'消息自然短，音色标记使用角色名，主角的回复由玩家输入。'},
{id:'notes',icon:'记',title:'自由草稿',type:'可变节点',status:'draft',x:740,y:510,role:'临时放还没决定的设定、灵感、素材和待验证想法。',source:'本地工作区',details:['灵感','待确认','参考链接','临时片段'],body:'创作变化时先放在这里，不强迫立刻归入世界书或人物卡。',instruction:'先收纳，不要自动写入正式世界书。'},
{id:'regex',icon:'正',title:'正则与格式',type:'适配节点',status:'ready',x:50,y:734,role:'管理手机气泡、语音、系统弹窗等输出格式的正则规则。',source:'st-card/regex/phone-bubble.json · phone-voice.json · phone-pill.json',details:['匹配表达式','替换模板','运行顺序','酒馆作用域'],body:'正则规则作为独立输入管理，导入 JSON 后可直接查看、编辑并接到手机运行或酒馆导出。',instruction:'只处理展示格式，不改动正文事实。'},
{id:'export',icon:'出',title:'酒馆导出',type:'适配节点',status:'ready',x:280,y:734,role:'把独立工作区编译成酒馆角色卡、世界书、正则和内嵌前端。',source:'酒馆导出脚本（可选接入）',details:['角色卡 JSON','PNG 卡包','世界书','正则','内嵌脚本'],body:'导出前查看编译后的提示词、事件和资源清单。',instruction:'只有通过检查的内容才写入酒馆导出物。'}
],links:[['style','story'],['ghost','story'],['model','story'],['story','characters'],['story','worldbook'],['story','images'],['images','ui'],['images','album'],['video','ui'],['characters','runtime'],['worldbook','runtime'],['ui','runtime'],['album','runtime'],['regex','runtime'],['runtime','export'],['worldbook','export'],['characters','export'],['regex','export']]};
const CARD_EXTRA_NODE_IDS=['cardProject','charaCardV2','worldbookExport','presetHarness','mvuRuntime','mvuRegexKit','tavernHelperJs','greetings','voiceManifest'];
const PROJECT_NODE_IDS={
  ruins:['story','style','ghost','model','characters','worldbook','images','video','ui','album','runtime','notes','regex','export'],
  signal:['story','style','ghost','model','characters','worldbook','images','video','ui','album','runtime','notes','regex','export'],
  phone_preset:['style','model','ui','runtime','regex','export','notes'],
  source_project:['story','style','ghost','model','characters','worldbook','images','video','ui','album','runtime','notes','regex','export'],
  template:['story','style','ghost','model','characters','worldbook','images','video','ui','album','runtime','notes','regex','export']
};
function projectProfile(id){return PROJECTS.find(p=>p.id===id)||PROJECTS[0]}
function projectStoreKey(){return STORAGE+':'+activeProject}
function makeTavernSeedNode(id,index,workspaceId){const def=TAVERN_NODE_DEFS[id];return {id:'type-'+id,icon:def.icon,title:def.title,type:def.type,status:'ready',x:50+(index%4)*230,y:910+Math.floor(index/4)*170,role:def.role,source:'当前卡片类型映射',details:clone(def.details||[]),body:'等待从当前卡片或 Discord 资料导入。',content:'等待从当前卡片或 Discord 资料导入。',instruction:def.instruction||'',workspaceId}}
function projectSeed(id){
  const profile=projectProfile(id),s=clone(seed);s.projectId=id;s.projectProfile=clone(profile);s.title=profile.title;
  if(profile.kind==='shared'){
    s.nodes=[
      {id:'sharedImport',icon:'入',title:'共享导入链路',type:'共享导入链路',status:'active',x:80,y:120,role:'Discord 文件、文件夹和 ZIP 拖入后，在这里统一解压、保留相对路径并交给分类器。',source:'工作台共享能力',details:['拖入','ZIP 解压','相对路径','批量运行'],body:'导入能力只保留一份。选择目标卡片后再写入卡片工作区。',instruction:'先导入，再识别和选择目标卡片，不自动合并卡片内容。',workspaceId:id},
      {id:'assetClassifier',icon:'分',title:'资产类型识别',type:'资产类型识别',status:'active',x:360,y:120,role:'识别角色卡、世界书、预设、正则、MVU、脚本、媒体和音色清单。',source:'工作台共享能力',details:['内容探针','节点类型','来源路径','识别结果'],body:'识别结果显示来源文件、卡片归属建议和目标节点。',instruction:'先识别类型和来源，再创建目标卡片节点。',workspaceId:id},
      {id:'cardRouter',icon:'路',title:'卡片资产路由',type:'卡片资产路由',status:'active',x:640,y:120,role:'将已识别资产送入选定卡片，防止不同卡片内容混到一起。',source:'工作台共享能力',details:['目标卡片','目标节点','路由记录'],body:'当前导入结果必须带有目标卡片和目标节点，未选择目标时停留在共享工作台。',instruction:'没有明确目标卡片时不写入任何卡片。',workspaceId:id},
      {id:'notes',icon:'记',title:'共享导入记录',type:'可变节点',status:'draft',x:920,y:120,role:'保存导入批次、识别结果和待确认的路由，不存放任何卡片正文。',source:'工作台共享能力',details:['批次','来源','待确认'],body:'这里记录共享能力产生的清单。',instruction:'只记录导入元数据，不复制卡片正文。',workspaceId:id}
    ];s.links=[['sharedImport','assetClassifier'],['assetClassifier','cardRouter'],['cardRouter','notes']];return s;
  }
  const allowed=new Set(PROJECT_NODE_IDS[id]||PROJECT_NODE_IDS.template);s.nodes=s.nodes.filter(n=>allowed.has(n.id));s.links=s.links.filter(p=>allowed.has(p[0])&&allowed.has(p[1]));
  const story=s.nodes.find(n=>n.id==='story');
  if(id==='signal'&&story){story.body='《示例项目·第241期》主剧情卡。保留第241期人物、世界书、手机和正则的独立边界。';story.instruction='推进主剧情卡当前章节，禁止把示例项目手机界面的运行状态写入本卡。'}
  if(id==='ruins'&&story){story.body='《示例项目·主角的手机界面》独立角色卡。主角进入封锁区域七日剧本，手机记录只跟随本卡。';story.instruction='推进主角视角内容，保留玩家控制边界和手机自然短消息。'}
  if(id==='phone_preset'&&story){story.body='该工作区只维护示例项目手机对话预设，不承载任何角色卡正文。';story.instruction='编辑提示词顺序与模型参数，不把剧情正文写入预设资产。'}
  if(id==='template'&&story){story.body='建立可迁移的剧情、世界书、人物卡、媒体和手机 UI 节点模板。';story.instruction='保持变量化，不写入某一部作品的固定事实。'}
  const workspaceId=id;
  s.nodes.forEach(n=>{n.workspaceId=workspaceId});
  if(profile.kind==='card'||profile.kind==='source')CARD_EXTRA_NODE_IDS.forEach((extra,index)=>{s.nodes.push(makeTavernSeedNode(extra,index,workspaceId))});
  return s;
}
let state=loadState(),selected='story',dragging=null,connectingFrom=null,bridgeOnline=false,modelSources={};
let workspaceMode='guided';
function configDefaults(n){if(n.id==='model')return {provider:'cindy',model:'host-selected',baseUrl:'',temperature:0.7,maxTokens:4096,context:16000};if(n.id==='images')return {provider:'cindy',model:'image-current',size:'2K',aspect:'1:1',count:1};if(n.id==='video')return {provider:'cindy',model:'video-current',aspect:'16:9',duration:20,music:'需要配乐'};return null}
function ensureConfigs(s){for(const n of s.nodes){const d=configDefaults(n);if(d)n.config=Object.assign({},d,n.config||{})}return s}
function loadState(){try{const raw=localStorage.getItem(projectStoreKey())||(activeProject==='ruins'?localStorage.getItem(STORAGE):null),saved=raw?JSON.parse(raw):null;if(!saved||!saved.nodes)return ensureConfigs(projectSeed(activeProject));const base=projectSeed(activeProject),old=new Map(saved.nodes.map(n=>[n.id,n]));base.nodes=base.nodes.map(n=>old.has(n.id)?Object.assign(n,old.get(n.id)):n);for(const n of saved.nodes)if(!base.nodes.some(x=>x.id===n.id)&&(!n.workspaceId||n.workspaceId===activeProject))base.nodes.push(Object.assign(n,{workspaceId:activeProject}));base.links=[...new Map([...(base.links||[]),...(saved.links||[])].filter(p=>p[0]&&p[1]&&base.nodes.some(n=>n.id===p[0])&&base.nodes.some(n=>n.id===p[1])).map(p=>[p.join('→'),p])).values()];return ensureConfigs(base)}catch(e){return ensureConfigs(projectSeed(activeProject))}}
function save(){state.projectId=activeProject;state.projectTitle=projectTitle(activeProject);state.projectProfile=clone(projectProfile(activeProject));state.nodes.forEach(n=>{n.workspaceId=activeProject});localStorage.setItem(projectStoreKey(),JSON.stringify(state));localStorage.setItem(PROJECTS_KEY+':active',activeProject)}
function nodeBy(id){return state.nodes.find(n=>n.id===id)}
function statusText(s){return s==='active'?'已接入':s==='ready'?'待配置':'草稿'}
function labelFor(k){return({card:'人物卡',character_card:'角色卡 v2',card_project:'TavernWeave 卡片项目',worldbook:'世界书',worldbook_export:'世界书导出',preset:'模型预设',preset_harness:'预设 / Harness',regex:'正则规则',mvu_runtime:'MVU Runtime',mvu_regex:'MVU Regex Kit',tavern_helper_js:'Tavern Helper JS',style:'文风素材',ghost:'怪物库',story:'剧情素材',greetings:'问候语',voice_manifest:'音色清单',images:'图片素材',video:'视频素材',audio:'音频资源',ui:'界面脚本',phone_ui:'手机 UI',shared_import:'共享导入链路',notes:'自由资料',config:'配置文件'})[k]||'导入资料'}
function iconFor(k){return({card:'卡',character_card:'人',card_project:'卡',worldbook:'书',worldbook_export:'书',preset:'预',preset_harness:'预',regex:'正',mvu_runtime:'变',mvu_regex:'正',tavern_helper_js:'JS',style:'文',ghost:'怪',story:'剧',greetings:'首',voice_manifest:'音',images:'图',video:'影',audio:'音',ui:'UI',phone_ui:'UI',shared_import:'入',notes:'记',config:'配'})[k]||'文'}
function targetFor(k){return({card:'characters',character_card:'characters',card_project:'type-cardProject',worldbook:'worldbook',worldbook_export:'type-worldbookExport',preset:'model',preset_harness:'type-presetHarness',regex:'regex',mvu_runtime:'type-mvuRuntime',mvu_regex:'type-mvuRegexKit',tavern_helper_js:'type-tavernHelperJs',style:'style',ghost:'ghost',story:'story',greetings:'type-greetings',voice_manifest:'type-voiceManifest',images:'images',video:'video',audio:'runtime',ui:'ui',phone_ui:'ui',shared_import:'sharedImport',notes:'notes',config:'notes'})[k]||'notes'}
function incoming(id){return state.links.filter(p=>p[1]===id).map(p=>nodeBy(p[0])).filter(Boolean)}
function outgoing(id){return state.links.filter(p=>p[0]===id).map(p=>nodeBy(p[1])).filter(Boolean)}
function ancestors(id,seen){seen=seen||new Set();let out=[];for(const n of incoming(id)){if(seen.has(n.id))continue;seen.add(n.id);out.push(n,...ancestors(n.id,seen))}return out}
function addLink(a,b){if(!a||!b||a===b||state.links.some(p=>p[0]===a&&p[1]===b))return false;state.links.push([a,b]);return true}
function toast(text){const el=$('#toast');if(!el)return;el.textContent=text;el.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>el.classList.remove('show'),2600)}
function installStyle(){const s=document.createElement('style');s.textContent='.node{width:214px;min-height:142px;z-index:1;transition:box-shadow .16s,border-color .16s,transform .16s,width .16s,min-height .16s}.node.expanded{width:320px;min-height:250px;z-index:8}.node.connecting{border-color:#b36d3c;box-shadow:0 0 0 4px rgba(179,109,60,.18),var(--shadow)}.node.drop-target{border-color:#4e8d80;box-shadow:0 0 0 4px rgba(78,141,128,.2),var(--shadow)}.node-expand,.node-edit{border:0;background:#edf2ee;color:#365d5d;border-radius:7px;font-size:9px;padding:4px 6px;cursor:pointer}.node-expand{margin-left:auto}.node-edit{background:#f4ece2;color:#865b39}.node-expanded-body{border-top:1px solid #e7e3db;margin-top:10px;padding-top:9px;font:10px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:#565b5a;white-space:pre-wrap;max-height:112px;overflow:auto}.node-inline-edit{border-top:1px solid #e7e3db;margin-top:9px;padding-top:8px;display:grid;gap:6px}.node-inline-edit label{font-size:9px;color:#77716a;display:grid;gap:3px}.node-inline-edit input,.node-inline-edit textarea,.node-inline-edit select{width:100%;border:1px solid #ddd8cf;background:#fffefa;border-radius:6px;padding:6px;color:#394649;font-size:10px}.node-inline-edit textarea{min-height:58px;resize:vertical;line-height:1.4}.node-inline-actions{display:flex;gap:6px}.node-inline-actions button{border:0;border-radius:7px;padding:5px 8px;font-size:9px;background:#edf2ee;color:#365d5d}.node-inline-actions .save-inline{background:#385f68;color:#fff}.node-expanded-meta{font-size:9px;color:#8a8178;margin-top:7px;line-height:1.45}.handle,.in-handle{cursor:crosshair!important}.canvas.drop-active{outline:3px dashed #4e8d80;outline-offset:-8px}.drop-hint{position:absolute;left:50%;top:14px;transform:translateX(-50%);padding:8px 14px;border-radius:11px;background:#2f5f63;color:#fff;font-size:11px;opacity:0;pointer-events:none;transition:.16s;z-index:20;box-shadow:0 8px 20px rgba(31,57,60,.2)}.canvas.drop-active .drop-hint{opacity:1}.bridge-status{display:inline-flex;align-items:center;gap:6px;font-size:10px;color:#777;padding:6px 9px;border:1px solid var(--line);border-radius:9px;background:#fffdf9}.bridge-dot{width:7px;height:7px;border-radius:50%;background:#b9a99b}.bridge-status.on .bridge-dot{background:#4b8b76}.bridge-status button{border:0;background:transparent;color:#365d5d;font-size:10px;padding:0;cursor:pointer}.input-row,.link-row{display:flex;align-items:center;gap:6px;margin:5px 0}.input-row button,.link-row button{border:0;background:#eef1ed;color:#365d5d;border-radius:7px;padding:4px 7px;font-size:10px;cursor:pointer}.link-row .unlink{margin-left:auto;background:#f6e9df;color:#8b5a38}.field textarea.instruction{min-height:58px}.run-log{font:10px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;background:#f0eee8;border-radius:8px;padding:8px;white-space:pre-wrap;max-height:130px;overflow:auto;color:#555}.drop-file-note{font-size:10px;line-height:1.45;color:#5d6867;background:#eef3f0;border-radius:8px;padding:8px}.node-config{border-top:1px solid #e7e3db;margin-top:9px;padding-top:8px;display:grid;gap:6px}.node-config-title{font-size:9px;color:#7c756c;letter-spacing:.02em}.node-config-grid{display:grid;grid-template-columns:1fr 1fr;gap:5px}.node-config label{font-size:9px;color:#77716a;display:grid;gap:3px}.node-config input,.node-config select{width:100%;border:1px solid #ddd8cf;background:#fffefa;border-radius:6px;padding:5px 6px;color:#394649;font-size:10px}.node-config .wide{grid-column:1/-1}.node-config .config-note{font-size:9px;color:#8b8177;line-height:1.35}.type-picker{display:grid;grid-template-columns:1fr 1fr;gap:6px}.type-picker label{font-size:11px;color:var(--muted);display:grid;gap:5px}.type-picker select,.type-picker input{width:100%;border:1px solid var(--line);background:#fffefa;border-radius:9px;padding:8px;color:var(--ink);font-size:12px}';document.head.append(s);const m=document.createElement('style');m.textContent='.context-menu,.node-picker{position:fixed;z-index:80;background:#fffdf9;border:1px solid #d8d4cb;border-radius:14px;box-shadow:0 18px 48px rgba(35,38,34,.18);color:#2b3032}.context-menu{width:210px;padding:7px}.context-menu button,.picker-row{width:100%;display:flex;align-items:center;gap:9px;border:0;background:transparent;border-radius:9px;padding:9px 10px;text-align:left;font-size:12px;color:#2b3032}.context-menu button:hover,.picker-row:hover{background:#eef3f0}.context-menu .menu-muted{color:#888;font-size:10px;cursor:default}.context-menu hr,.node-picker hr{border:0;border-top:1px solid #ece8e0;margin:6px 2px}.menu-arrow{margin-left:auto;color:#8b928e}.node-picker{width:318px;max-height:min(620px,calc(100vh - 24px));overflow:hidden;display:flex;flex-direction:column}.picker-head{display:flex;align-items:center;gap:8px;padding:13px 14px 9px}.picker-head strong{font-size:13px}.picker-search{margin:0 12px 8px;display:flex;align-items:center;gap:6px;border:1px solid #e0ddd6;background:#fff;border-radius:9px;padding:7px 9px}.picker-search input{border:0;outline:0;background:transparent;width:100%;font-size:11px}.picker-list{overflow:auto;padding:0 8px 8px}.picker-group-title{font-size:10px;color:#87817a;padding:9px 9px 5px}.picker-row{font-size:11px;padding:8px 9px}.picker-icon{width:22px;height:22px;border-radius:7px;background:#eef3f0;color:#386568;display:grid;place-items:center;font-size:11px;flex:none}.picker-row .menu-arrow{font-size:15px}.picker-submenu{margin:0 0 5px 30px;border-left:1px solid #dce4df;padding-left:7px}.picker-submenu .picker-row{font-size:10px}.picker-footer{border-top:1px solid #ece8e0;padding:8px 11px;display:flex;gap:6px}.picker-footer button{border:1px solid #e0ddd6;background:#fff;border-radius:8px;padding:6px 8px;font-size:10px;color:#53615f}.picker-empty{padding:18px 10px;color:#888;font-size:11px;text-align:center}';document.head.append(m)}
function initChrome(){const actions=$('.top-actions');if(actions&&!$('#bridgeStatus')){const el=document.createElement('span');el.id='bridgeStatus';el.className='bridge-status';el.innerHTML='<i class="bridge-dot"></i><span class="bridge-label">本地桥未连接</span><button type="button">检测</button>';el.querySelector('button').onclick=()=>checkBridge(false);actions.prepend(el)}const c=$('#canvas');if(c&&!$('#dropHint')){const h=document.createElement('div');h.id='dropHint';h.className='drop-hint';h.textContent='释放文件或文件夹到画布，工作台会自动识别、连线并保存';c.append(h)}}
function nodeConfigKind(n){return n.configKind||(n.id==='model'||n.id==='images'||n.id==='video'?n.id:'')}
function ensureContextPanels(){
  if(!$('#contextMenu')){const el=document.createElement('div');el.id='contextMenu';el.className='context-menu';el.hidden=true;document.body.append(el)}
  if(!$('#nodePicker')){const el=document.createElement('div');el.id='nodePicker';el.className='node-picker';el.hidden=true;document.body.append(el)}
  return {menu:$('#contextMenu'),picker:$('#nodePicker')}
}
function closeContextPanels(){const {menu,picker}=ensureContextPanels();menu.hidden=true;picker.hidden=true;menu.style.display='none';picker.style.display='none'}
function placeFloating(el,x,y,w,h){el.style.left=Math.max(10,Math.min(window.innerWidth-w-10,x))+'px';el.style.top=Math.max(10,Math.min(window.innerHeight-h-10,y))+'px'}
function showCanvasContextMenu(e){
  const {menu,picker}=ensureContextPanels();
  contextState={x:e.clientX,y:e.clientY,nodeId:e.target.closest('.node')?.dataset.id||null};
  picker.hidden=true;picker.style.display='none';
  menu.innerHTML='<button type="button" data-context-add><span>＋</span><span>添加节点</span><span class="menu-arrow">›</span></button><button type="button" data-context-upload><span>↥</span><span>上传资料</span></button><button type="button" data-context-save><span>▣</span><span>保存到项目资产</span></button><hr><button type="button" class="menu-muted" data-context-close>取消</button>';
  placeFloating(menu,e.clientX,e.clientY,210,180);menu.style.display='';menu.hidden=false;
  menu.querySelector('[data-context-add]').onclick=()=>{menu.hidden=true;showNodePicker(contextState.x+8,contextState.y+8)};
  menu.querySelector('[data-context-upload]').onclick=()=>{$('#fileInput')?.click();closeContextPanels()};
  menu.querySelector('[data-context-save]').onclick=()=>{toast('当前节点内容已保存在项目工作区');closeContextPanels()};
  menu.querySelector('[data-context-close]').onclick=closeContextPanels;
}
function pickerItemHtml(item){return '<button type="button" class="picker-row" data-picker-item="'+esc(item.id)+'"><span class="picker-icon">'+esc(item.icon)+'</span><span>'+esc(item.title)+'</span></button>'}
function renderPickerItems(query,expanded){
  const list=$('#pickerList');if(!list)return;query=String(query||'').trim().toLowerCase();let html='';
  for(const group of TAVERN_NODE_GROUPS){
    const matches=group.items.filter(i=>!query||[i.title,i.type,i.role].join(' ').toLowerCase().includes(query));
    if(!matches.length)continue;
    if(group.submenu){
      html+='<div class="picker-group-title">'+esc(group.label)+'</div><button type="button" class="picker-row" data-picker-sub="'+esc(group.label)+'"><span class="picker-icon">脚</span><span>脚本</span><span class="menu-arrow">'+(expanded||query?'⌃':'›')+'</span></button>';
      if(expanded||query)html+='<div class="picker-submenu">'+matches.map(pickerItemHtml).join('')+'</div>';
    }else{html+='<div class="picker-group-title">'+esc(group.label)+'</div>'+matches.map(pickerItemHtml).join('')}
  }
  list.innerHTML=html||'<div class="picker-empty">没有匹配的酒馆节点</div>';
  list.querySelector('[data-picker-sub]')?.addEventListener('click',()=>{renderPickerItems(query,!expanded)});
  list.querySelectorAll('[data-picker-item]').forEach(b=>b.addEventListener('click',()=>createTavernNode(b.dataset.pickerItem)));
}
function showNodePicker(x,y){
  const {menu,picker}=ensureContextPanels();menu.hidden=true;menu.style.display='none';
  picker.innerHTML='<div class="picker-head"><strong>添加酒馆节点</strong><span class="menu-arrow">⌕</span></div><label class="picker-search"><span>⌕</span><input id="pickerSearch" placeholder="搜索节点类型" autocomplete="off"></label><div class="picker-list" id="pickerList"></div><div class="picker-footer"><button type="button" data-picker-upload>上传资料</button><button type="button" data-picker-history>从生成历史选择</button></div>';
  placeFloating(picker,x,y,318,520);picker.style.display='';picker.hidden=false;renderPickerItems('',false);
  $('#pickerSearch').addEventListener('input',e=>renderPickerItems(e.target.value,false));
  picker.querySelector('[data-picker-upload]').onclick=()=>{$('#fileInput')?.click();closeContextPanels()};
  picker.querySelector('[data-picker-history]').onclick=()=>{toast('生成历史入口已保留，当前工作区只读取本地已导入资源');closeContextPanels()};
  $('#pickerSearch').focus();
}
function createTavernNode(typeId){
  const def=TAVERN_NODE_DEFS[typeId];if(!def)return;
  const canvas=$('#canvas'),inner=$('#canvasInner'),cr=canvas.getBoundingClientRect();
  const count=state.nodes.filter(n=>n.type===def.type).length;
  const x=Math.max(26,Math.min(1080,contextState.x-cr.left+canvas.scrollLeft-100+(count%2)*24));
  const y=Math.max(36,Math.min(880,contextState.y-cr.top+canvas.scrollTop-70+(count%3)*22));
  const n={id:uid('tavern'),icon:def.icon,title:count?def.title+' '+(count+1):def.title,type:def.type,status:'draft',x,y,role:def.role,source:'本地工作区新建节点',details:clone(def.details||[]),body:'在这里编辑'+def.title+'的内容。',content:'在这里编辑'+def.title+'的内容。',instruction:def.instruction||'',configKind:def.configKind};
  if(def.config)n.config=clone(def.config);
  state.nodes.push(n);
  if(contextState.nodeId&&contextState.nodeId!==n.id)addLink(contextState.nodeId,n.id);
  selected=n.id;save();closeContextPanels();render();toast('已添加「'+n.title+'」');
}
function initContextMenu(){
  const c=$('#canvas');if(!c||c.dataset.contextReady)return;c.dataset.contextReady='1';
  c.addEventListener('contextmenu',e=>{if(e.target.closest('input,textarea,select'))return;e.preventDefault();showCanvasContextMenu(e)});
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('.context-menu,.node-picker'))closeContextPanels()});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')closeContextPanels()});
}
function setBridgeStatus(on,detail){bridgeOnline=on;const e=$('#bridgeStatus');if(!e)return;e.classList.toggle('on',on);e.querySelector('.bridge-label').textContent=on?'本地桥已连接':'本地桥未连接';if(detail)e.title=detail}
async function checkBridge(silent){try{const r=await fetch(BRIDGE+'/health',{cache:'no-store'}),d=await r.json();setBridgeStatus(Boolean(d.ok),d.projectRoot);if(!silent)toast('本地桥已连接，可以执行生成器');return d}catch(e){setBridgeStatus(false);if(!silent)toast('没有检测到本地桥，请运行 server.py');return null}}
function updateHumanPanel(){
  const profile=projectProfile(activeProject),badge=$('#humanProjectBadge'),title=$('#humanPanelTitle'),desc=$('#humanPanelDesc'),tip=$('#humanTip'),writingButton=$('[data-human=writing]');
  if(!badge||!title||!desc)return;
  const shared=profile.kind==='shared';
  badge.textContent=shared?'共享工作台':profile.kind==='preset'?'预设资产':'当前卡片';
  title.textContent=shared?'整理 Discord 资料':profile.title;
  desc.textContent=shared?'把文件、文件夹或 ZIP 拖进来，先识别类型，再选择要写入的卡片。不同卡片会保持独立。':profile.kind==='preset'?'维护手机对话预设，先调整文风和模型拼接，再接入手机运行。':'从当前卡片继续创作。导入参考资料，推进剧情，然后打开手机或准备媒体。';
  if(tip)tip.textContent=shared?'共享导入只负责识别和路由。选择目标卡片后，资料会复制到对应工作区。':'需要精细编辑正则、MVU、世界书或连线时，切换到上方的“节点模式”。';
  if(writingButton)writingButton.hidden=!profile.novelId;
}
function setWorkspaceMode(mode){
  workspaceMode=mode==='advanced'?'advanced':'guided';
  const canvas=$('#canvas'),workspace=$('#workspace'),boardTitle=$('#boardTitle'),boardHint=$('#boardHint');
  document.body.classList.toggle('guided-mode',workspaceMode==='guided');
  if(canvas){canvas.classList.toggle('guided',workspaceMode==='guided');canvas.classList.toggle('advanced',workspaceMode==='advanced');}
  if(workspace){workspace.classList.toggle('guided',workspaceMode==='guided');workspace.classList.toggle('advanced',workspaceMode==='advanced');}
  if(boardTitle)boardTitle.textContent=workspaceMode==='guided'?'创作台':'节点画布';
  if(boardHint)boardHint.textContent=workspaceMode==='guided'?'先做事，需要时再进入节点模式':'可编辑节点、类型、端口连线和运行配置';
  $$('[data-mode]').forEach(tab=>{const on=tab.dataset.mode===workspaceMode;tab.classList.toggle('on',on);tab.setAttribute('aria-pressed',on?'true':'false')});
  updateHumanPanel();
}
function render(){setWorkspaceMode(workspaceMode);renderNodes();renderInspector();drawLinks();compile()}
function sourceForNode(n){return modelSources[n.config?.provider||'cindy']||null}
function modelKindForNode(n){const kind=nodeConfigKind(n);return kind==='images'?'image':kind==='video'?'video':kind==='audio'?'audio':'chat'}
function compatibleModels(n){const source=sourceForNode(n),models=source?.models||[],allowed=modelKindForNode(n);if(!source)return [];if(source.id==='cindy')return models.filter(m=>m.kind===allowed);const typed=models.filter(m=>m.kind);return typed.length?typed.filter(m=>m.kind===allowed):models}
function modelFieldForNode(n){const source=sourceForNode(n),current=String(n.config?.model||''),models=compatibleModels(n);if(!source||n.config?.provider==='manual')return '<input data-config="model" value="'+esc(current)+'" placeholder="由来源提供">';let options=models.map(m=>'<option value="'+esc(m.id)+'" '+(m.id===current?'selected':'')+'>'+esc((m.name||m.id)+' · '+m.id)+'</option>').join('');if(current&&!models.some(m=>m.id===current))options='<option value="'+esc(current)+'" selected>当前配置 · '+esc(current)+'</option>'+options;if(!options)options='<option value="">暂无可用模型</option>';return '<select data-config="model">'+options+'</select>'}
async function loadModelSources(){try{const r=await fetch(BRIDGE+'/model-sources',{cache:'no-store'});const d=await r.json();if(d.ok){modelSources=Object.fromEntries((d.sources||[]).map(s=>[s.id,s]));render()}}catch(e){modelSources={}}}
function renderNodeConfig(n){
  const c=n.config,kind=nodeConfigKind(n);
  if(!c||!kind)return '';
  const modelField=modelFieldForNode(n);
  const providerOptions='<option value="cindy" '+(c.provider==='cindy'?'selected':'')+'>Cindy · Host 当前模型</option><option value="ccswitch" '+(c.provider==='ccswitch'?'selected':'')+'>CC Switch · 本机代理</option><option value="manual" '+(c.provider==='manual'?'selected':'')+'>自定义 OpenAI 兼容</option>';
  if(kind==='model')return '<div class="node-config" data-kind="model"><div class="node-config-title">模型连接</div><div class="node-config-grid"><label>来源<select data-config="provider">'+providerOptions+'</select></label><label>模型 ID'+modelField+'</label><label class="wide">Base URL<input data-config="baseUrl" value="'+esc(c.baseUrl||'')+'" placeholder="CC Switch: http://127.0.0.1:15721"></label><label>温度<input type="number" step="0.1" min="0" max="2" data-config="temperature" value="'+esc(c.temperature)+'"></label><label>最大输出<input type="number" step="1" min="1" data-config="maxTokens" value="'+esc(c.maxTokens)+'"></label><label class="wide">上下文长度<input type="number" step="1" min="256" data-config="context" value="'+esc(c.context)+'"></label></div><div class="config-note">Cindy 目录已按聊天、图片、视频和音频分类。只保存模型 ID，不保存 API Key。</div></div>';
  if(kind==='images')return '<div class="node-config" data-kind="images"><div class="node-config-title">图片参数</div><div class="node-config-grid"><label>来源<select data-config="provider">'+providerOptions+'</select></label><label>模型 ID'+modelField+'</label><label>尺寸<select data-config="size"><option '+(c.size==='1K'?'selected':'')+'>1K</option><option '+(c.size==='2K'?'selected':'')+'>2K</option><option '+(c.size==='4K'?'selected':'')+'>4K</option></select></label><label>比例<select data-config="aspect"><option '+(c.aspect==='1:1'?'selected':'')+'>1:1</option><option '+(c.aspect==='4:3'?'selected':'')+'>4:3</option><option '+(c.aspect==='16:9'?'selected':'')+'>16:9</option><option '+(c.aspect==='9:16'?'selected':'')+'>9:16</option></select></label><label>生成数量<input type="number" min="1" max="8" data-config="count" value="'+esc(c.count)+'"></label></div><div class="config-note">图片节点显示 5 个 Cindy 图片模型，包括 Seedream 5.5、Seedream 5 Lite 和 Seedream 5 Pro。</div></div>';
  return '<div class="node-config" data-kind="video"><div class="node-config-title">视频参数</div><div class="node-config-grid"><label>来源<select data-config="provider">'+providerOptions+'</select></label><label>模型 ID'+modelField+'</label><label>画幅<select data-config="aspect"><option '+(c.aspect==='16:9'?'selected':'')+'>16:9</option><option '+(c.aspect==='9:16'?'selected':'')+'>9:16</option><option '+(c.aspect==='1:1'?'selected':'')+'>1:1</option></select></label><label>时长（秒）<input type="number" min="1" max="120" data-config="duration" value="'+esc(c.duration)+'"></label><label class="wide">配乐<select data-config="music"><option '+(c.music==='需要配乐'?'selected':'')+'>需要配乐</option><option '+(c.music==='无配乐'?'selected':'')+'>无配乐</option><option '+(c.music==='已有音轨'?'selected':'')+'>已有音轨</option></select></label></div><div class="config-note">视频节点显示 6 个 Cindy 视频模型，包括 Seedance 2.5、Seedance 2.5 Flash 和 Seedance 2.6。</div></div>';
}
function bindNodeConfig(el,n){el.querySelectorAll('[data-config]').forEach(input=>{input.addEventListener('pointerdown',e=>e.stopPropagation());input.addEventListener('click',e=>e.stopPropagation());input.addEventListener('change',()=>{n.config=n.config||{};let v=input.value;if(input.type==='number')v=Number(v);n.config[input.dataset.config]=v;if(input.dataset.config==='provider'&&v==='ccswitch'&&!n.config.baseUrl&&nodeConfigKind(n)==='model')n.config.baseUrl='http://127.0.0.1:15721';save();if(nodeConfigKind(n)==='model'&&input.dataset.config==='provider')render();else toast('节点参数已保存')})})}
function nodeTypeOptions(n){
  const current=String(n.type||'可变节点');
  const types=NODE_TYPES.includes(current)?NODE_TYPES:[...NODE_TYPES,current];
  return types.map(t=>'<option value="'+esc(t)+'" '+(t===current?'selected':'')+'>'+esc(t)+'</option>').join('');
}
function renderNodes(){
  const inner=$('#canvasInner');
  if(!inner)return;
  inner.querySelectorAll('.node').forEach(n=>n.remove());
  for(const n of state.nodes){
    const el=document.createElement('article');
    el.className='node '+(n.id===selected?'selected ':'')+(n.status==='active'?'done ':'')+(n.status==='draft'?'wait ':'')+(n.expanded?'expanded ':'')+(connectingFrom===n.id?'connecting':'');
    el.dataset.id=n.id;
    const viewportWidth=$('#canvas').clientWidth||900;
    const displayX=n.expanded?Math.min(n.x,Math.max(26,viewportWidth-350)):n.x;
    el.style.left=displayX+'px';
    el.style.top=n.y+'px';
    const body=(n.content||n.body||'').slice(0,3000);
    const meta=n.fileMeta?'<div class="node-expanded-meta">识别为：'+esc(labelFor(n.fileMeta.kind))+' · '+esc(n.fileMeta.name)+(n.fileMeta.target?' · 已接入「'+esc(nodeBy(n.fileMeta.target)?.title||n.fileMeta.target)+'」':'')+'</div>':'';
    const inline=n.expanded?'<div class="node-inline-edit" data-inline-editor="'+esc(n.id)+'"><label>节点名称<input data-inline="title" value="'+esc(n.title)+'"></label><label>节点类型<select data-inline="type">'+nodeTypeOptions(n)+'</select></label><label>节点职责<textarea data-inline="role">'+esc(n.role||'')+'</textarea></label><label>当前内容<textarea data-inline="body">'+esc(n.content||n.body||'')+'</textarea></label><div class="node-inline-actions"><button type="button" class="save-inline">保存节点</button><button type="button" class="open-inspector">更多字段</button></div></div>':'';
    el.innerHTML='<span class="in-handle" title="输入端口"></span><span class="handle" title="输出端口"></span><div class="node-head"><div class="node-icon">'+esc(n.icon)+'</div><div><h3>'+esc(n.title)+'</h3><div class="node-type">'+esc(n.type)+'</div></div><button class="node-edit" type="button">编辑</button><button class="node-expand" type="button">'+(n.expanded?'收起':'展开')+'</button></div><p class="node-body">'+esc(n.role||'')+'</p>'+(n.expanded?'<div class="node-expanded-body">'+esc(body)+'</div>'+meta+inline+renderNodeConfig(n):'')+'<div class="node-foot"><span class="pill '+(n.status==='active'?'green':n.status==='draft'?'gold':'')+'">'+statusText(n.status)+'</span><span class="pill">'+(n.details||[]).length+' 项</span>'+(n.fileMeta?'<span class="pill">已导入</span>':'')+'</div>';
    el.addEventListener('pointerdown',startDrag);
    el.addEventListener('click',()=>{selected=n.id;renderInspector();document.querySelectorAll('.node.selected').forEach(x=>x.classList.remove('selected'));el.classList.add('selected')});
    el.addEventListener('dblclick',e=>{if(e.target.closest('button,.handle,.in-handle,input,textarea,select'))return;n.expanded=!n.expanded;save();render()});
    el.querySelector('.node-edit').onclick=e=>{e.stopPropagation();selected=n.id;renderInspector();document.querySelector('#inspector')?.scrollIntoView({block:'nearest'})};
    el.querySelector('.node-expand').onclick=e=>{e.stopPropagation();n.expanded=!n.expanded;save();render()};
    el.querySelector('.handle').onclick=e=>{e.stopPropagation();beginConnect(n.id)};
    el.querySelector('.in-handle').onclick=e=>{e.stopPropagation();finishConnect(n.id)};
    const inlineEditor=el.querySelector('[data-inline-editor]');
    if(inlineEditor){
      inlineEditor.querySelectorAll('input,textarea,select,button').forEach(control=>control.addEventListener('pointerdown',e=>e.stopPropagation()));
      inlineEditor.querySelector('.save-inline').onclick=e=>{e.stopPropagation();n.title=inlineEditor.querySelector('[data-inline="title"]').value.trim()||n.title;n.type=inlineEditor.querySelector('[data-inline="type"]').value||n.type;n.role=inlineEditor.querySelector('[data-inline="role"]').value.trim()||n.role;n.body=inlineEditor.querySelector('[data-inline="body"]').value;n.content=n.body;save();render();toast('节点已保存')};
      inlineEditor.querySelector('.open-inspector').onclick=e=>{e.stopPropagation();selected=n.id;renderInspector()};
    }
    bindNodeConfig(el,n);
    el.addEventListener('dragover',e=>{e.preventDefault();el.classList.add('drop-target');e.dataTransfer.dropEffect='copy'});
    el.addEventListener('dragleave',()=>el.classList.remove('drop-target'));
    el.addEventListener('drop',async e=>{e.preventDefault();el.classList.remove('drop-target');importFiles(await filesFromTransfer(e.dataTransfer),n.id)});
    inner.append(el);
  }
}
function beginConnect(id){connectingFrom=id;render();toast('已选择「'+nodeBy(id).title+'」的输出端口，请点击目标节点左侧输入端口')}
function finishConnect(id){if(!connectingFrom){toast('先点击上游节点右侧的输出端口');return}if(connectingFrom===id){toast('不能连接到自身');return}const from=connectingFrom,ok=addLink(from,id);connectingFrom=null;save();render();toast(ok?'已建立「'+nodeBy(from).title+'」→「'+nodeBy(id).title+'」的输入关系':'这条连接已经存在')}
function startDrag(e){
  if(e.button!==0||e.target.closest('button,.handle,.in-handle,input,textarea,select,label'))return;
  const el=e.currentTarget,n=nodeBy(el.dataset.id),r=$('#canvasInner').getBoundingClientRect();
  selected=n.id;
  dragging={n,el,dx:e.clientX-r.left-n.x,dy:e.clientY-r.top-n.y,startX:e.clientX,startY:e.clientY,moved:false};
  el.setPointerCapture&&el.setPointerCapture(e.pointerId);
  el.addEventListener('pointermove',moveDrag);
  el.addEventListener('pointerup',endDrag,{once:true});
}
function moveDrag(e){
  if(!dragging)return;
  if(!dragging.moved){
    const distance=Math.hypot(e.clientX-dragging.startX,e.clientY-dragging.startY);
    if(distance<5)return;
    dragging.moved=true;
  }
  const r=$('#canvasInner').getBoundingClientRect(),n=dragging.n;
  n.x=Math.max(26,Math.min(1060,e.clientX-r.left-dragging.dx));
  n.y=Math.max(36,Math.min(880,e.clientY-r.top-dragging.dy));
  dragging.el.style.left=n.x+'px';
  dragging.el.style.top=n.y+'px';
  drawLinks();
}
function endDrag(){if(!dragging)return;const moved=dragging.moved;save();dragging=null;if(moved)toast('节点位置已保存')}
function drawLinks(){const svg=$('#links'),inner=$('#canvasInner');if(!svg||!inner)return;svg.innerHTML='';for(const p of state.links){const a=inner.querySelector('[data-id="'+p[0]+'"]'),b=inner.querySelector('[data-id="'+p[1]+'"]');if(!a||!b)continue;const x1=a.offsetLeft+a.offsetWidth,y1=a.offsetTop+a.offsetHeight/2,x2=b.offsetLeft,y2=b.offsetTop+b.offsetHeight/2,mid=(x1+x2)/2,path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d','M '+x1+' '+y1+' C '+mid+' '+y1+', '+mid+' '+y2+', '+x2+' '+y2);path.setAttribute('fill','none');path.setAttribute('stroke',p[0]===connectingFrom?'#c46f3d':'#9eaaa4');path.setAttribute('stroke-width',p[0]===connectingFrom?'2.4':'1.5');path.setAttribute('stroke-dasharray','4 4');svg.append(path)}}
function renderInspector(){
  const box=$('#inspector'),n=nodeBy(selected);
  if(!n){box.innerHTML='<div class="node-placeholder">请选择一个节点</div>';return}
  const ins=incoming(n.id),outs=outgoing(n.id),file=n.fileMeta?'<div class="drop-file-note">文件：'+esc(n.fileMeta.name)+'<br>识别：'+esc(labelFor(n.fileMeta.kind))+'<br>大小：'+esc(formatBytes(n.fileMeta.size))+(n.fileMeta.target?'<br>已接入：'+esc(nodeBy(n.fileMeta.target)?.title||n.fileMeta.target):'')+'</div>':'';
  box.innerHTML='<h2>'+esc(n.title)+'</h2><p class="inspector-sub">'+esc(n.type)+' · '+statusText(n.status)+(connectingFrom?' · 正在连线':'')+'</p><div class="type-picker"><label>节点类型<select id="editType">'+nodeTypeOptions(n)+'</select></label><label>自定义类型<input id="editCustomType" value="" placeholder="可覆盖上面的类型"></label></div>'+file+'<div class="field"><label>节点名称</label><input id="editTitle" value="'+esc(n.title)+'"></div><div class="field"><label>节点职责</label><textarea id="editRole">'+esc(n.role||'')+'</textarea></div><div class="field"><label>自然语言指令</label><textarea class="instruction" id="editInstruction" placeholder="例如：把这个 Discord 下载的世界书接到世界书生成节点，作为第一章参考">'+esc(n.instruction||'')+'</textarea><button class="btn" id="applyInstruction">解析并应用</button></div><div class="field"><label>本地来源或生成器</label><div class="source-path">'+esc(n.source||'')+'</div></div><div class="field"><label>输入来源（连线会进入编译上下文）</label>'+(ins.length?ins.map(x=>'<div class="input-row"><button data-jump="'+esc(x.id)+'">'+esc(x.title)+'</button><span>→ 本节点</span></div>').join(''):'<div class="node-expanded-meta">暂无输入。点击其他节点右侧圆点，再点击本节点左侧圆点。</div>')+'</div><div class="field"><label>节点细节</label><div class="detail-list">'+(n.details||[]).map(x=>'<span class="detail-chip">'+esc(x)+'</span>').join('')+'</div></div><div class="field"><label>状态</label><select id="editStatus"><option value="active" '+(n.status==='active'?'selected':'')+'>已接入</option><option value="ready" '+(n.status==='ready'?'selected':'')+'>待配置</option><option value="draft" '+(n.status==='draft'?'selected':'')+'>草稿</option></select></div><div class="field"><label>当前内容</label><textarea id="editBody">'+esc(n.content||n.body||'')+'</textarea></div><div class="field"><label>下游连接</label>'+(outs.length?outs.map(x=>'<div class="link-row"><span>本节点 → '+esc(x.title)+'</span><button class="unlink" data-unlink="'+esc(x.id)+'">断开</button></div>').join(''):'<div class="node-expanded-meta">暂无下游连接。</div>')+'</div><div class="inspector-actions"><button class="btn primary" id="saveNode">保存节点</button><button class="btn" id="runNode">运行节点</button><button class="btn" id="toggleExpand">'+(n.expanded?'收起内容':'展开内容')+'</button></div><div id="runLog"></div>';
  $$('#inspector [data-jump]').forEach(b=>b.onclick=()=>{selected=b.dataset.jump;render()});
  $$('#inspector [data-unlink]').forEach(b=>b.onclick=()=>{state.links=state.links.filter(p=>!(p[0]===n.id&&p[1]===b.dataset.unlink));save();render();toast('连接已断开')});
  $('#saveNode').onclick=()=>{n.title=$('#editTitle').value.trim()||n.title;n.type=$('#editCustomType').value.trim()||$('#editType').value||n.type;n.role=$('#editRole').value.trim()||n.role;n.instruction=$('#editInstruction').value.trim();n.status=$('#editStatus').value;n.body=$('#editBody').value;n.content=n.body;save();render();toast('节点已保存')};
  $('#toggleExpand').onclick=()=>{n.expanded=!n.expanded;save();render()};
  $('#runNode').onclick=()=>runNode(n);
  $('#applyInstruction').onclick=()=>applyInstruction(n,$('#editInstruction').value);
}
function applyInstruction(n,t){t=t.trim();if(!t){toast('先写一句自然语言指令');return}n.instruction=t;n.body=(n.body||'')+String.fromCharCode(10)+String.fromCharCode(10)+'本轮指令：'+t;const names=state.nodes.map(x=>x.title).sort((a,b)=>b.length-a.length),name=names.find(x=>t.includes(x));if(name){const target=state.nodes.find(x=>x.title===name);if(target&&target.id!==n.id){addLink(n.id,target.id);toast('已识别目标「'+name+'」并建立连接')}}if(/停用|暂停/.test(t))n.status='draft';if(/启用|接入/.test(t))n.status='active';save();render()}
function compile(){const root=nodeBy(selected)||nodeBy('story')||state.nodes[0];if(!root){$('#compileMeta').textContent='当前工作区暂无节点';$('#compileOutput').textContent='';return}const chain=[...ancestors(root.id).reverse(),root].filter((n,i,a)=>a.findIndex(x=>x.id===n.id)===i),source=chain.length?chain:state.nodes.filter(n=>n.status==='active'),nl=String.fromCharCode(10);$('#compileMeta').textContent='已启用 '+state.nodes.filter(n=>n.status==='active').length+' 个节点 · '+state.links.length+' 条输入连接';$('#compileOutput').textContent=source.map(n=>'【'+n.title+'】'+nl+(n.instruction||n.body)).join(nl+nl)+nl+nl+'—— 上述内容按节点输入顺序编译。运行模型前可在本地桥中继续加工，未配置的模型不会被假装调用。'}
function showRunLog(text){const e=$('#runLog');if(e)e.innerHTML='<div class="run-log">'+esc(text)+'</div>'}
function utf8Base64(value){
  const bytes=new TextEncoder().encode(String(value||''));
  let binary='';
  for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
  return btoa(binary);
}
function bytesBase64(bytes){
  let binary='';
  for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
  return btoa(binary);
}
async function uploadImportedNode(node){
  const file=IMPORT_FILE_BLOBS.get(node.id);
  const bytes=file?new Uint8Array(await file.arrayBuffer()):null;
  const data=bytes?bytesBase64(bytes):utf8Base64(node.content||node.body||'');
  if(!data)return '';
  const response=await fetch(BRIDGE+'/langflow/upload',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({flowId:'71ff4ff8-5d11-4ede-a207-1090d2089d11',files:[{name:node.fileMeta?.name||node.title,data}]})});
  const result=await response.json();
  if(!response.ok||!result.ok)throw new Error(result.error||result.detail||'文件上传失败');
  return (result.paths||[])[0]||'';
}
async function runNode(n){
  if(n.id==='story'){$('#promptModal')?.classList.add('show');return}
  if(n.id==='runtime'){$('#phoneModal')?.classList.add('show');return}
  const nl=String.fromCharCode(10);
  if(n.fileMeta){
    if(!bridgeOnline){showRunLog('资料已识别并连接到「'+(nodeBy(n.fileMeta.target)?.title||n.fileMeta.target||'下游节点')+'」。'+nl+'要运行这条下游链，请先启动本地桥。'+nl+nl+'命令：python3 酒馆创作工作台/server.py');toast('资料已接入，等待本地桥');return}
    const target=nodeBy(n.fileMeta.target),targetName=target?.title||n.fileMeta.target||'下游节点';
    const batchId=n.fileMeta.batchId;
    const batch=batchId?state.nodes.filter(item=>item.fileMeta?.batchId===batchId):[n];
    const content=String(n.content||n.body||'');
    showRunLog('正在上传 '+batch.length+' 个资料并送入「'+targetName+'」…');
    (async()=>{
      const filePaths=[];
      for(const item of batch){
        const path=await uploadImportedNode(item);
        if(path)filePaths.push(path);
      }
      if(!filePaths.length)throw new Error('没有可上传的文件内容');
      const response=await fetch(BRIDGE+'/langflow/run',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({flowId:'71ff4ff8-5d11-4ede-a207-1090d2089d11',inputValue:content,inputType:'chat',outputType:'any',outputComponent:'TavernDragDropImporter-main',filePaths})});
      const d=await response.json();
      if(!response.ok||!d.ok)throw new Error(d.error||d.detail||'LangFlow 运行失败');
      showRunLog('已送入 '+targetName+nl+'本批 '+batch.length+' 个文件'+nl+JSON.stringify(d.result,null,2));
      toast('整批导入资料已运行');
    })()
      .catch(e=>{showRunLog('下游运行失败：'+e.message+nl+'请确认官方 LangFlow 已启动且迁移流程已保存。');toast('下游运行失败')});
    return
  }
  const names={worldbook:'fix_worldbook.py',characters:'apply_actual.py',export:'tw_card.py export'};
  if(!names[n.id]){toast(n.title+'：当前可编辑，真实生成器待配置');return}
  if(!bridgeOnline){showRunLog('未执行。先启动本地桥，再点击运行节点。'+nl+nl+'命令：python3 酒馆创作工作台/server.py');toast('本地桥未连接');return}
  showRunLog('正在执行 '+names[n.id]+' …');
  fetch(BRIDGE+'/run',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({nodeId:n.id,state:state})})
    .then(async r=>{const d=await r.json();if(!r.ok||!d.ok)throw new Error(d.error||d.stderr||'执行失败');showRunLog((d.stdout||'执行完成')+nl+(d.output||''));toast(n.title+' 已执行')})
    .catch(e=>{showRunLog('执行失败：'+e.message);toast(n.title+' 执行失败')})
}
const IMPORT_MAX_FILES=512;
const IMPORT_MAX_BYTES=256*1024*1024;
const IMPORT_MAX_ENTRY_BYTES=64*1024*1024;
const IMPORT_FILE_BLOBS=new Map();
function importPath(file){return String(file?._discordPath||file?.webkitRelativePath||file?.name||'').replace(/\\/g,'/').replace(/^\/+/, '')}
function importBaseName(file){const p=importPath(file),parts=p.split('/');return parts[parts.length-1]||p||'导入资料'}
function importExtension(file){const name=importPath(file).toLowerCase(),dot=name.lastIndexOf('.');return dot>=0?name.slice(dot+1):''}
function importMime(path){const ext=String(path).toLowerCase().split('.').pop();return ({json:'application/json',jsonl:'application/x-ndjson',txt:'text/plain',md:'text/markdown',yaml:'text/yaml',yml:'text/yaml',js:'text/javascript',html:'text/html',css:'text/css',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',mp4:'video/mp4',webm:'video/webm',mov:'video/quicktime'})[ext]||'application/octet-stream'}
function withImportPath(file,path){try{Object.defineProperty(file,'_discordPath',{value:path,configurable:true})}catch(e){file._discordPath=path}return file}
async function inflateZipRaw(bytes){
  if(typeof DecompressionStream!=='function')throw new Error('当前浏览器不支持 ZIP 解压，请先在本机解压后拖入');
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function readZipEntries(file,depth){
  if((depth||0)>3)throw new Error('压缩包嵌套超过 3 层');
  const source=new Uint8Array(await file.arrayBuffer());
  if(source.length<22)throw new Error('ZIP 文件不完整');
  const view=new DataView(source.buffer,source.byteOffset,source.byteLength);
  const min=Math.max(0,source.length-22-0xffff);let eocd=-1;
  for(let i=source.length-22;i>=min;i--){if(view.getUint32(i,true)===0x06054b50){eocd=i;break}}
  if(eocd<0)throw new Error('未找到 ZIP 目录');
  const disk=view.getUint16(eocd+4,true),cdDisk=view.getUint16(eocd+6,true);
  if(disk||cdDisk)throw new Error('不支持分卷 ZIP');
  const count=view.getUint16(eocd+10,true),cdSize=view.getUint32(eocd+12,true),cdOffset=view.getUint32(eocd+16,true);
  if(cdOffset+cdSize>source.length)throw new Error('ZIP 目录越界');
  const out=[];let pos=cdOffset;
  for(let index=0;index<count&&pos+46<=source.length;index++){
    if(view.getUint32(pos,true)!==0x02014b50)break;
    const flags=view.getUint16(pos+8,true),method=view.getUint16(pos+10,true);
    const compressed=view.getUint32(pos+20,true),uncompressed=view.getUint32(pos+24,true);
    const nameLen=view.getUint16(pos+28,true),extraLen=view.getUint16(pos+30,true),commentLen=view.getUint16(pos+32,true),localOffset=view.getUint32(pos+42,true);
    const rawName=new TextDecoder('utf-8',{fatal:false}).decode(source.slice(pos+46,pos+46+nameLen));
    pos+=46+nameLen+extraLen+commentLen;
    const safeName=rawName.replace(/\\/g,'/').split('/').filter(part=>part&&part!=='.'&&part!=='..').join('/');
    if(!safeName||safeName.endsWith('/')||safeName.startsWith('__MACOSX/')||safeName==='.DS_Store')continue;
    if(flags&1)continue;
    if(compressed===0xffffffff||uncompressed===0xffffffff)throw new Error('ZIP64 条目暂不支持：'+safeName);
    if(uncompressed>IMPORT_MAX_ENTRY_BYTES)continue;
    if(localOffset+30>source.length||view.getUint32(localOffset,true)!==0x04034b50)continue;
    const localNameLen=view.getUint16(localOffset+26,true),localExtraLen=view.getUint16(localOffset+28,true),dataStart=localOffset+30+localNameLen+localExtraLen;
    if(dataStart+compressed>source.length)continue;
    let payload=source.slice(dataStart,dataStart+compressed);
    if(method===8)payload=await inflateZipRaw(payload);
    else if(method!==0)continue;
    if(payload.byteLength>IMPORT_MAX_ENTRY_BYTES)continue;
    out.push(withImportPath(new File([payload],importBaseName({name:safeName}),{type:importMime(safeName),lastModified:Date.now()}),safeName));
  }
  return out;
}
async function expandImportFiles(files){
  const output=[],skipped=[];let totalBytes=0;
  async function walk(list,depth){
    for(const file of [...(list||[])]){
      if(output.length>=IMPORT_MAX_FILES){skipped.push(importPath(file)+'（超过 '+IMPORT_MAX_FILES+' 个文件上限）');continue}
      const path=importPath(file),ext=importExtension(file),size=Number(file.size||0);
      if(size&&totalBytes+size>IMPORT_MAX_BYTES){skipped.push(path+'（超过批量大小上限）');continue}
      totalBytes+=size;
      if(ext==='zip'){
        try{const entries=await readZipEntries(file,depth||0);await walk(entries,(depth||0)+1)}catch(error){skipped.push(path+'（'+error.message+'）')}
      }else output.push(file);
    }
  }
  await walk(files,0);return{files:output,skipped,totalBytes}
}
async function filesFromTransfer(dataTransfer){
  const items=[...(dataTransfer?.items||[])],entries=items.map(item=>item.webkitGetAsEntry?.()).filter(Boolean);
  if(!entries.length)return[...(dataTransfer?.files||[])];
  const output=[];
  async function walk(entry,prefix){
    if(entry.isFile){
      await new Promise(resolve=>entry.file(file=>{withImportPath(file,(prefix?prefix+'/':'')+file.name);output.push(file);resolve()},()=>resolve()));
      return;
    }
    if(!entry.isDirectory)return;
    const reader=entry.createReader();
    while(true){
      const batch=await new Promise(resolve=>reader.readEntries(resolve,()=>resolve([])));
      if(!batch.length)break;
      for(const child of batch)await walk(child,(prefix?prefix+'/':'')+entry.name);
    }
  }
  for(const entry of entries)await walk(entry,'');
  return output.length?output:[...(dataTransfer?.files||[])];
}
async function readPngMetadata(file){const bytes=new Uint8Array(await file.arrayBuffer()),dec=new TextDecoder();let off=8,texts=[];while(off+12<=bytes.length){const len=new DataView(bytes.buffer,bytes.byteOffset+off,4).getUint32(0),typ=dec.decode(bytes.slice(off+4,off+8)),data=bytes.slice(off+8,off+8+len);off+=12+len;if(typ==='tEXt'){const z=data.indexOf(0);if(z>0)texts.push(dec.decode(data.slice(0,z))+'='+dec.decode(data.slice(z+1)))}else if(typ==='iTXt'){const z=data.indexOf(0);if(z>0){let p=z+1,flag=data[p++],method=data[p++];while(p<data.length&&data[p]!==0)p++;p++;while(p<data.length&&data[p]!==0)p++;p++;while(p<data.length&&data[p]!==0)p++;p++;texts.push(dec.decode(data.slice(0,z))+'='+dec.decode(data.slice(p)))}}if(typ==='IEND')break}for(const x of texts){const v=x.slice(x.indexOf('=')+1);if(x.startsWith('chara=')||x.startsWith('ccv3=')){try{return JSON.parse(atob(v))}catch(e){}}}return null}
function parseJson(t){try{return JSON.parse(t)}catch(e){return null}}
function parseJsonLines(t){const rows=[];for(const line of String(t||'').split(/\r?\n/)){const value=line.trim();if(!value||value.startsWith('#'))continue;try{rows.push(JSON.parse(value))}catch(e){return null}}return rows.length?rows:null}
function structuredText(v){try{return JSON.stringify(v,null,2)}catch(e){return ''}}
function structuredLooksLikeCard(v){const root=v&&typeof v==='object'?(v.data&&typeof v.data==='object'?v.data:v):null;if(!root)return false;const spec=String(v.spec||root.spec||'').toLowerCase();return spec.includes('chara')||Boolean(root.name&&(root.first_mes||root.mes_example||root.personality||root.description||root.character_book))}
async function inspectFile(file){
  const path=importPath(file),name=path.toLowerCase(),ext=importExtension(file);
  const isText=['json','jsonl','txt','md','yaml','yml','js','html','css','ts'].includes(ext);
  const probeText=isText?await file.text():'';
  let structured=ext==='png'?await readPngMetadata(file).catch(()=>null):ext==='json'?parseJson(probeText):ext==='jsonl'?parseJsonLines(probeText):null;
  const root=structured&&typeof structured==='object'?(structured.data&&typeof structured.data==='object'?structured.data:structured):null;
  const probe=(probeText+' '+structuredText(structured)+' '+name).toLowerCase();
  const ids=Array.isArray(root?.kits)?root.kits.map(x=>String(x?.id||'').toLowerCase()).join(' '):'';
  const components=Array.isArray(root?.components)?root.components:[];
  const explicitChara=String(root?.spec||structured?.spec||'').toLowerCase().includes('chara_card_v2')||Boolean(root?.name&&(root?.first_mes||root?.mes_example||root?.personality||root?.character_book));
  let kind='notes';
  if(name.startsWith('readme')||name.includes('state-cases'))kind='notes';
  else if(['mp3','wav','m4a','ogg','aac'].includes(ext))kind='audio';
  else if(['mp4','webm','mov','m4v'].includes(ext))kind='video';
  else if(['png','jpg','jpeg','webp','gif'].includes(ext))kind=structuredLooksLikeCard(structured)||/card|角色卡|人物卡|chara/.test(probe)?'card':'images';
  else if(/tavernweave\.card-project|projectformat\s*[:=]\s*[\"']?tavernweave|cardtype\s*[:=]/.test(probe))kind='card_project';
  else if(explicitChara||structuredLooksLikeCard(structured))kind='character_card';
  else if(ids.includes('mvu-runtime')||(/runtime\.js|mvu[ _-]*runtime|变量运行时/.test(probe)&&!/readme|导入说明/.test(name)))kind='mvu_runtime';
  else if(ids.includes('mvu-regex')||/mvu[ _-]*regex|display-placeholder|hide-history/.test(probe))kind='mvu_regex';
  else if(/phone-ui|phone\.js|影集|手机界面|底版/.test(probe)||(['js','ts','css','html','htm'].includes(ext)&&/手机/.test(probe)))kind='phone_ui';
  else if(/tavern_helper|js-slash-runner|酒馆助手/.test(probe)||components.some(x=>String(x?.kind||'').toLowerCase()==='script'&&/tavern/.test(String(x?.file||'').toLowerCase())))kind='tavern_helper_js';
  else if(/character_book|worldbook|entries|世界书|世界观|lorebook/.test(probe))kind='worldbook_export';
  else if(/regex_scripts|findregex|replacestring|正则/.test(probe))kind='regex';
  else if(/chat_completion_source|openai_model|openrouter_model|temperature|top_p|max_tokens|presets?|预设|采样|prompt_order|prompts/.test(probe))kind='preset_harness';
  else if(/voice_manifest|音色清单|voice[_ -]?id|音色 id|manifest\.json/.test(probe)&&/voice|音色|speaker|角色名/.test(probe))kind='voice_manifest';
  else if(/greetings?\b|问候语|first[_ -]?mes|开场消息|greetings\//.test(probe))kind='greetings';
  else if(/侵入式|文风|恐怖文风|写作风格|style/.test(probe))kind='style';
  else if(/鬼怪|怪物|monster|封锁区/.test(probe))kind='ghost';
  else if(/剧情|剧本|章节|story|scene/.test(probe))kind='story';
  else if(['js','html','css','ts'].includes(ext))kind='ui';
  const cardName=root?.metadata?.name||root?.name||root?.data?.name||'';
  const content=(structured?structuredText(structured):probeText)||path;
  return{kind,content:content.slice(0,120000),preview:content.slice(0,1200),structured:!!structured,parsed:structured,path,cardName:String(cardName||''),componentKind:components.map(x=>x?.kind).filter(Boolean)}
}
function formatBytes(n){if(!n)return'0 B';if(n<1024)return n+' B';if(n<1048576)return(n/1024).toFixed(1)+' KB';return(n/1048576).toFixed(1)+' MB'}
function applyImportedPreset(info,targetId){
  if(!['preset','preset_harness'].includes(info.kind)||targetId!=='model'||!info.parsed)return false;
  const rawSource=Array.isArray(info.parsed)?info.parsed.find(v=>v&&typeof v==='object'&&!Array.isArray(v)):info.parsed;
  const source=rawSource&&(rawSource.settings||rawSource.parameters||rawSource.data||rawSource);
  if(!source||typeof source!=='object')return false;
  const modelNode=nodeBy(targetId);if(!modelNode)return false;const config=modelNode.config||{};let changed=false;
  const textValue=(...keys)=>{for(const key of keys){if(typeof source[key]==='string'&&source[key].trim())return source[key].trim()}return ''};
  const numberValue=(...keys)=>{for(const key of keys){const value=Number(source[key]);if(Number.isFinite(value))return value}return null};
  const provider=textValue('provider','provider_id','source');if(['cindy','ccswitch','manual'].includes(provider.toLowerCase())){config.provider=provider.toLowerCase();changed=true}
  const model=textValue('model','model_id','modelId','model_name','modelName');if(model){config.model=model;changed=true}
  const baseUrl=textValue('base_url','baseUrl','api_base','endpoint');if(baseUrl){config.baseUrl=baseUrl;changed=true}
  const temperature=numberValue('temperature','temp');if(temperature!==null){config.temperature=Math.max(0,Math.min(2,temperature));changed=true}
  const maxTokens=numberValue('max_tokens','maxTokens','max_new_tokens');if(maxTokens!==null){config.maxTokens=Math.max(1,Math.round(maxTokens));changed=true}
  const context=numberValue('context','context_length','max_context');if(context!==null){config.context=Math.max(256,Math.round(context));changed=true}
  const topP=numberValue('top_p','topP');if(topP!==null){config.topP=Math.max(0,Math.min(1,topP));changed=true}
  if(changed){modelNode.config=config;modelNode.status='active'}
  return changed;
}
async function routeSharedBatch(batchId,targetProject){
  if(activeProject!=='shared_workbench'||!targetProject||targetProject==='shared_workbench')return 0;
  const sourceItems=state.nodes.filter(n=>n.fileMeta?.batchId===batchId&&!n.fileMeta?.routedTo);
  if(!sourceItems.length)return 0;
  const sharedProject=activeProject,sharedState=state;
  activeProject=targetProject;state=loadState();let added=0;
  for(const source of sourceItems){
    const mapped=targetFor(source.fileMeta.kind),target=nodeBy(mapped)?mapped:(nodeBy('notes')?'notes':'');
    const routed=clone(source);routed.id=uid('routed');routed.workspaceId=targetProject;routed.x=Math.min(1060,520+(added%3)*230);routed.y=Math.min(880,740+Math.floor(added/3)*170);routed.fileMeta=Object.assign({},routed.fileMeta,{targetProject,routedFrom:sharedProject,target,routedTo:targetProject});
    state.nodes.push(routed);if(IMPORT_FILE_BLOBS.has(source.id))IMPORT_FILE_BLOBS.set(routed.id,IMPORT_FILE_BLOBS.get(source.id));if(target)addLink(routed.id,target);added++;
  }
  save();activeProject=sharedProject;state=sharedState;sourceItems.forEach(source=>{source.fileMeta.routedTo=targetProject;source.fileMeta.targetProject=targetProject});save();render();toast('已把 '+added+' 个资料写入「'+projectTitle(targetProject)+'」');return added;
}
async function importFiles(files,targetId){
  const report={imported:[],failed:[],skipped:[]};let expanded;const batchId=uid('import-batch');
  try{expanded=await expandImportFiles(files);report.skipped.push(...expanded.skipped)}catch(error){report.failed.push({name:'批量导入',error:error.message});return report}
  for(const file of expanded.files){
    try{
      const info=await inspectFile(file),requestedTarget=targetId||'',mappedTarget=activeProject==='shared_workbench'?'cardRouter':targetFor(info.kind),target=nodeBy(requestedTarget)?requestedTarget:(nodeBy(mappedTarget)?mappedTarget:'notes'),tn=nodeBy(target),id=uid('file'),displayName=info.path||importPath(file)||file.name,placement=report.imported.length,baseX=tn?Math.max(26,tn.x-230):520,baseY=tn?tn.y:740,importX=Math.min(1060,baseX+(placement%3)*230),importY=Math.min(880,baseY+Math.floor(placement/3)*170);
      const duplicate=state.nodes.find(existing=>existing.fileMeta&&existing.fileMeta.path===displayName&&Number(existing.fileMeta.size||0)===Number(file.size||0));
      if(duplicate){report.skipped.push(displayName+'（已导入）');continue}
      const sourceLabel=info.cardName?' · 来源卡片：'+info.cardName:'';
      const n={id,icon:iconFor(info.kind),title:displayName,type:'导入·'+labelFor(info.kind),status:'active',x:importX,y:importY,role:'已识别为'+labelFor(info.kind)+sourceLabel+'，可继续编辑后送入下游节点。',source:displayName,details:['拖入文件','已解析','可编辑'],body:info.preview||displayName,content:info.content||info.preview||displayName,instruction:'把这份导入资料作为'+labelFor(info.kind)+'输入，保留原文并按下游节点处理。',fileMeta:{name:displayName,size:file.size,type:file.type,kind:info.kind,target:target,structured:info.structured,path:info.path||displayName,batchId,cardName:info.cardName||'',workspaceId:activeProject}};
      IMPORT_FILE_BLOBS.set(id,file);
      state.nodes.push(n);addLink(id,target);const configured=applyImportedPreset(info,target);selected=id;report.imported.push({name:displayName,kind:info.kind,target,configured});
    }catch(error){report.failed.push({name:importPath(file),error:error.message})}
  }
  if(report.imported.length){save();render();if(activeProject==='shared_workbench'&&sharedTargetProject)await routeSharedBatch(batchId,sharedTargetProject)}
  const summary='已导入 '+report.imported.length+' 个资料'+(report.skipped.length?'，跳过 '+report.skipped.length+' 个':'')+(report.failed.length?'，失败 '+report.failed.length+' 个':'');toast(summary);
  return report
}
function addNode(){const b=$('#addBtn'),r=b?.getBoundingClientRect();contextState={x:r?r.left:r?0:window.innerWidth/2,y:r?r.bottom:90,nodeId:null};showNodePicker(contextState.x,contextState.y)}
function projectTitle(id){return PROJECTS.find(p=>p.id===id)?.title||id}
function defaultNodeForProject(id){return id==='shared_workbench'?'sharedImport':'story'}
function syncProjectSelects(){const profile=projectProfile(activeProject),kindLabel=profile.kind==='shared'?'共享能力':profile.kind==='card'?'独立卡片':profile.kind==='preset'?'预设资产':'工作区';const options=PROJECTS.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.title)+' · '+esc(p.kind==='shared'?'共享能力':p.kind==='card'?'独立卡片':p.kind==='preset'?'预设资产':'工作区')+'</option>').join('');['#projectSelect','#agentProjectSelect'].forEach(q=>{const el=$(q);if(!el)return;el.innerHTML=options;el.value=activeProject});const targetOptions=PROJECTS.filter(p=>['card','source','preset'].includes(p.kind)).map(p=>'<option value="'+esc(p.id)+'">'+esc(p.title)+'</option>').join('');const targetEl=$('#sharedTargetCard');if(targetEl){targetEl.innerHTML=targetOptions;targetEl.value=sharedTargetProject}if($('#sharedRoute'))$('#sharedRoute').classList.toggle('show',activeProject==='shared_workbench');if($('#guidedTitle'))$('#guidedTitle').textContent=activeProject==='shared_workbench'?'共享导入工作台':profile.title;if($('#guidedHint'))$('#guidedHint').textContent=activeProject==='shared_workbench'?'先选目标卡片，再拖入 Discord 文件':'先导入参考资料，再从剧情创作节点开始';if($('#currentProjectLabel'))$('#currentProjectLabel').textContent=profile.title;if($('#currentProjectMeta'))$('#currentProjectMeta').textContent=profile.role||'当前工作区';if($('#projectKindLabel'))$('#projectKindLabel').textContent=kindLabel;updateHumanPanel()}
function switchProject(id){if(!PROJECTS.some(p=>p.id===id)||id===activeProject)return;save();activeProject=id;state=loadState();selected=defaultNodeForProject(id);connectingFrom=null;syncProjectSelects();render();agentLog('已切换到「'+projectTitle(id)+'」。每个项目独立保存节点、连线和导入资料。','ai');toast('已切换项目：'+projectTitle(id))}
function agentLog(text,who){const log=$('#agentLog');if(!log)return;const item=document.createElement('div');item.className='agent-msg '+(who==='user'?'user':'ai');item.textContent=text;log.append(item);log.scrollTop=log.scrollHeight}
function agentIntent(raw){const t=String(raw||'').trim();if(!t){toast('先写一句要推进的创作意图');return}agentLog(t,'user');const touched=[],linked=[];const touch=id=>{const n=nodeBy(id);if(n&&!touched.includes(n.title))touched.push(n.title);return n};const link=(a,b)=>{touch(a);touch(b);if(addLink(a,b))linked.push(nodeBy(a).title+' → '+nodeBy(b).title)};const story=touch('story')||touch('sharedImport');if(/剧情|剧本|章节|场景|公寓|冲突|故事/.test(t)&&story){story.body=t+'\n\n本轮由 Agent 记录，后续由模型节点生成具体正文。';story.instruction='把用户意图拆成可验证的剧情事实，保留主角的知情边界和玩家控制边界。';selected=story.id;}
if(/文风|恐怖|侵入式/.test(t))link('style','story');if(/世界书|怪物|封锁区|鬼怪/.test(t)){link('ghost','story');link('story','worldbook');const n=nodeBy('worldbook');n.body='按本轮意图命中世界书条目，不提前泄露角色未知信息。\n\n'+t}
if(/人物|角色卡|NPC|人设/.test(t)){link('story','characters');touch('characters')}if(/图片|场景图|立绘|图标|照片|相册/.test(t)){link('story','images');link('images','album');link('images','ui');const n=nodeBy('images');n.body='图片资产任务：'+t+'\n\n输出提示词、尺寸、构图和资产命名，不虚构已经生成的图片。'}if(/视频|动画|分镜|配乐|台词/.test(t)){link('story','video');link('video','ui');const n=nodeBy('video');n.body='视频任务：'+t+'\n\n输出分镜、台词、配乐、画面节奏和时长约束，不虚构已渲染文件。'}if(/手机|对话|聊天|相册|前端|正则/.test(t)){link('story','runtime');if(/正则/.test(t))link('regex','runtime');if(/相册/.test(t))link('album','runtime');touch('runtime')}if(/导入|Discord|文件|JSON|PNG|预设/.test(t)){if(activeProject==='shared_workbench'){link('sharedImport','assetClassifier');link('assetClassifier','cardRouter');touch('sharedImport');touch('assetClassifier');touch('cardRouter')}else touch('notes')}save();render();const model=$('#agentModel')?.value||'';const mode=model.includes('LangFlow')?'LangFlow 节点待启动，已先写入本地编译上下文':'当前只编译上下文，未调用模型';agentLog('已把意图映射到：'+(touched.length?touched.join('、'):'剧情创作')+'。'+(linked.length?'\n新增连接：'+linked.join('、'):'')+'\n'+mode+'。请在画布展开节点继续编辑。','ai');toast('Agent 已更新节点路径')}
function exportProject(){const p=Object.assign({},state,{projectId:activeProject,projectTitle:projectTitle(activeProject),exportedAt:new Date().toISOString(),format:'free-studio.workflow.v2'}),blob=new Blob([JSON.stringify(p,null,2)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=activeProject+'-自由创作工作台.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),500);toast('项目 JSON 已导出')}
function cleanupAutomatedArtifacts(){
  const isTestFile=n=>Boolean(n.fileMeta&&/^phone-regex(?:-\d+)?\.json$/i.test(String(n.fileMeta.name||'')));
  const isTestDraft=n=>n.title==='新内容节点';
  const ids=new Set(state.nodes.filter(n=>isTestFile(n)||isTestDraft(n)).map(n=>n.id));
  if(!ids.size)return 0;
  state.nodes=state.nodes.filter(n=>!ids.has(n.id));
  state.links=state.links.filter(pair=>!ids.has(pair[0])&&!ids.has(pair[1]));
  if(ids.has(selected))selected=defaultNodeForProject(activeProject);
  save();
  return ids.size;
}
function reset(){state=projectSeed(activeProject);selected=defaultNodeForProject(activeProject);connectingFrom=null;save();render();toast('已恢复当前项目示例')}
async function checkLangflow(){const badge=$('#agentStatus');try{const r=await fetch(BRIDGE+'/langflow/health',{cache:'no-store'}),d=await r.json();if(d.ok){badge?.classList.add('on');if(badge)badge.lastChild.textContent='LangFlow 已连接';return true}if(badge){badge.classList.remove('on');badge.lastChild.textContent='LangFlow 待启动'}return false}catch(e){if(badge){badge.classList.remove('on');badge.lastChild.textContent='仅编译上下文'}return false}}
function openWritingStudio(){
  const profile=projectProfile(activeProject),novelId=profile.novelId;
  if(!novelId){toast('当前卡片还没有绑定 OpenNovelWriter 文本项目，请先在配置中填写 novelId');return}
  const frame=$('#writingFrame');
  if(frame)frame.src=OPENNOVELWRITER_BASE+encodeURIComponent(novelId);
  $('#writingModal')?.classList.add('show');
}
function guideAction(kind){
  if(kind==='import'){$('#fileInput')?.click();return}
  if(kind==='story'){const n=nodeBy('story');if(n){selected='story';render();$('#promptModal')?.classList.add('show')}else toast('共享工作台先导入资料，再切换到目标卡片写剧情');return}
  if(kind==='run'){const n=nodeBy(selected)||nodeBy('story')||nodeBy('runtime')||state.nodes[0];if(n)runNode(n);return}
  if(kind==='export'){exportProject();return}
}
function bind(){installStyle();initChrome();initContextMenu();$$('[data-mode]').forEach(b=>b.addEventListener('click',()=>setWorkspaceMode(b.dataset.mode)));$$('[data-human=phone]').forEach(b=>b.addEventListener('click',()=>{selected='runtime';render();$('#phoneModal')?.classList.add('show')}));$$('[data-human=writing]').forEach(b=>b.addEventListener('click',openWritingStudio));$$('[data-human=assets]').forEach(b=>b.addEventListener('click',()=>{selected='images';setWorkspaceMode('advanced');render();document.querySelector('[data-id=images]')?.scrollIntoView({block:'center',inline:'center',behavior:'smooth'});toast('已打开图片与视频节点')}));$$('[data-guide]').forEach(b=>b.addEventListener('click',()=>guideAction(b.dataset.guide)));$('#sharedTargetCard')?.addEventListener('change',e=>{sharedTargetProject=e.target.value;localStorage.setItem(SHARED_TARGET_KEY,sharedTargetProject);toast('导入目标已设为「'+projectTitle(sharedTargetProject)+'」')});$$('[data-close]').forEach(b=>b.onclick=()=>$('#'+b.dataset.close)?.classList.remove('show'));$('#addBtn').onclick=addNode;$('#exportBtn').onclick=exportProject;$('#resetBtn').onclick=reset;$('#importBtn').onclick=()=>$('#fileInput').click();$('#fileInput').onchange=e=>{importFiles(e.target.files);e.target.value=''};$$('.source-item').forEach(b=>b.onclick=()=>{const map={story:'story',style:'style',ghost:'ghost',persona:'characters',phone:'runtime',icons:'ui',album:'album',video:'video',worldbook:'worldbook',card:'characters',export:'export'},id=map[b.dataset.source];if(id){selected=id;render();document.querySelector('[data-id="'+id+'"]')?.scrollIntoView({block:'center',inline:'center',behavior:'smooth'})}});$('#prepareStory').onclick=()=>{const task=$('#storyTask').value.trim(),story=nodeBy('story'),nl=String.fromCharCode(10);story.body=task+nl+nl+'已挂接素材：悬疑恐怖文风、怪物资料、人物提示词和章节节点。';story.instruction='按本轮任务推进，保留主角的玩家控制边界。';save();$('#storyResult').textContent='已生成本轮上下文草稿。它会通过连线进入世界书、人物卡和媒体节点。';$('#promptModal').classList.remove('show');selected='story';render();toast('剧情创作节点已更新')};const c=$('#canvas');let depth=0;c.addEventListener('dragenter',e=>{e.preventDefault();depth++;c.classList.add('drop-active')});c.addEventListener('dragover',e=>{e.preventDefault();e.dataTransfer.dropEffect='copy'});c.addEventListener('dragleave',e=>{depth--;if(depth<=0){depth=0;c.classList.remove('drop-active')}});c.addEventListener('drop',async e=>{e.preventDefault();depth=0;c.classList.remove('drop-active');if(!e.target.closest('.node'))importFiles(await filesFromTransfer(e.dataTransfer))});document.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key==='s'){e.preventDefault();save();toast('工作区已保存')}});checkBridge(true)}
function bindAgentUI(){syncProjectSelects();const panel=$('#agentPanel');$('#agentBtn')?.addEventListener('click',()=>{panel?.classList.toggle('show');checkLangflow()});$('#agentClose')?.addEventListener('click',()=>panel?.classList.remove('show'));$('#projectSelect')?.addEventListener('change',e=>switchProject(e.target.value));$('#agentProjectSelect')?.addEventListener('change',e=>switchProject(e.target.value));$$('[data-agent]').forEach(b=>b.addEventListener('click',()=>agentIntent(b.dataset.agent)));$('#agentSend')?.addEventListener('click',()=>{const input=$('#agentInput');agentIntent(input.value);input.value=''});$('#agentInput')?.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey||e.shiftKey)&&e.key==='Enter'){e.preventDefault();$('#agentSend')?.click()}});checkLangflow()}
async function selfTest(){
  const report=[];
  const importedTestIds=[];
  const createdTestIds=[];
  const check=(ok,name)=>{report.push((ok?'PASS ':'FAIL ')+name);if(!ok)throw new Error(name)};
  try{
    check(state.nodes.length>=14,'示例节点已加载');
    check(Boolean($('[data-human=writing]')&&!$('[data-human=writing]').hidden),'OpenNovelWriter 文本创作入口可见');
    const card=await inspectFile(new File(['{"name":"主角","first_mes":"开场"}'],'discord-rolecard.json',{type:'application/json'}));
    check(['card','character_card'].includes(card.kind),'人物卡 JSON 自动识别');
    const book=await inspectFile(new File(['{"entries":{"怪物":{"key":["封锁区"],"content":""}}}'],'怪物世界书.json',{type:'application/json'}));
    check(['worldbook','worldbook_export'].includes(book.kind),'世界书 JSON 自动识别');
    const preset=await inspectFile(new File(['{"temperature":0.7,"top_p":0.9}'],'手机预设.json',{type:'application/json'}));
    check(['preset','preset_harness'].includes(preset.kind),'模型预设 JSON 自动识别');
    const jsonl=await inspectFile(new File(['{"temperature":0.7}\n{"top_p":0.9}'],'Discord/手机预设.jsonl',{type:'application/x-ndjson'}));
    check(['preset','preset_harness'].includes(jsonl.kind)&&jsonl.structured,'JSONL 模型预设自动识别');
    const modelConfigBefore=clone(nodeBy('model').config);
    check(applyImportedPreset({kind:'preset',parsed:{temperature:1.1,max_tokens:128}},'model'),'导入预设会应用模型参数');
    check(nodeBy('model').config.temperature===1.1&&nodeBy('model').config.maxTokens===128,'导入预设参数已写入模型节点');
    nodeBy('model').config=modelConfigBefore;
    const yaml=await inspectFile(new File(['entries:\n  怪物:\n    key: 封锁区\n    content: 触发'],'Discord/怪物世界书.yaml',{type:'text/yaml'}));
    check(['worldbook','worldbook_export'].includes(yaml.kind),'YAML 世界书自动识别');
    const project=await inspectFile(new File(['{"projectFormat":"tavernweave.card-project","cardType":"mvu","kits":[{"id":"mvu-runtime"}]}'],'st-card/card.json',{type:'application/json'}));
    check(project.kind==='card_project','TavernWeave 卡片项目自动识别');
    const mvu=await inspectFile(new File(['{"id":"mvu-regex","files":{"display-placeholder.json":"x"}}'],'mvu-regex-kit.json',{type:'application/json'}));
    check(mvu.kind==='mvu_regex','MVU Regex Kit 自动识别');
    const helper=await inspectFile(new File(['{"tavern_helper":{"scripts":[]}}'],'tavern-helper.json',{type:'application/json'}));
    check(helper.kind==='tavern_helper_js','Tavern Helper JS 自动识别');
    const voice=await inspectFile(new File(['{"voice_id":"pending","role":"主角"}'],'voices/主角/manifest.json',{type:'application/json'}));
    check(voice.kind==='voice_manifest','音色清单自动识别');
    showCanvasContextMenu({clientX:760,clientY:330,target:$('#canvas')});
    check(!$('#contextMenu').hidden&&Boolean($('#contextMenu [data-context-add]')),'画布右键菜单可打开');
    $('#contextMenu [data-context-add]').click();
    check(Boolean($('#contextMenu').hidden&&!$('#nodePicker').hidden&&$('#pickerSearch')),'右键添加节点后打开类型面板');
    check(Boolean($('#pickerSearch')),'添加节点面板可打开并搜索');
    $('[data-picker-sub]')?.click();
    check(Boolean($('#pickerList .picker-submenu [data-picker-item="regexScript"]')),'脚本二级类型可展开');
    createTavernNode('imageAsset');
    createdTestIds.push(selected);
    const imageNode=nodeBy(selected);
    check(Boolean(imageNode&&imageNode.configKind==='images'),'图片资源节点可创建');
    imageNode.expanded=true;render();
    check(Boolean(document.querySelector('.node-config[data-kind="images"]')),'图片节点显示生成参数');
    contextState={x:760,y:330,nodeId:'story'};
    createTavernNode('videoAsset');
    createdTestIds.push(selected);
    check(Boolean(state.links.some(p=>p[0]==='story'&&p[1]===selected)),'右键已有节点后新节点可自动连线');
    closeContextPanels();
    const before=state.nodes.length;
    const beforeIds=new Set(state.nodes.map(x=>x.id));
    await importFiles([new File(['{"regex_scripts":[]}'],'phone-regex.json',{type:'application/json'}),new File(['{"regex_scripts":[{"id":2}]}'],'phone-regex-2.json',{type:'application/json'})]);
    importedTestIds.push(...state.nodes.filter(x=>!beforeIds.has(x.id)).map(x=>x.id));
    check(state.nodes.length===before+2,'拖入资料会新建节点');
    check(state.links.some(x=>x[1]==='regex'),'导入资料会接入对应节点');
    const importedBatch=importedTestIds.map(id=>nodeBy(id)?.fileMeta?.batchId).filter(Boolean);
    check(importedBatch.length===2&&importedBatch[0]===importedBatch[1],'同批拖入资料保留批次，可一起运行');
    const n=nodeBy(selected);n.expanded=true;render();check(document.querySelector('.node.expanded'),'节点展开可渲染');
    check(document.querySelector('#editType'),'检查栏提供节点类型选择');
    check(document.querySelector('.node-inline-edit select[data-inline=\"type\"]'),'展开节点提供类型选择');
    const oldType=n.type,oldBody=n.body,editType=$('#editType'),editBody=$('#editBody');
    editType.value='正则脚本';editBody.value='节点编辑验收内容';$('#saveNode').click();
    check(n.type==='正则脚本'&&n.body==='节点编辑验收内容','节点类型与内容可保存');
    n.type=oldType;n.body=oldBody;n.content=oldBody;save();render();
    check(ancestors('regex').length>0,'连接会进入上游输入链');
    const health=await checkBridge(true);check(Boolean(health&&health.ok),'本地桥健康检查');
    const box=document.createElement('pre');box.id='selfTestResult';box.style='position:fixed;right:18px;bottom:18px;z-index:99999;background:#1e3539;color:#fff;padding:12px 14px;border-radius:10px;font:12px/1.6 ui-monospace;white-space:pre-wrap;max-width:430px';box.textContent=report.join(String.fromCharCode(10));document.body.append(box);
  }catch(e){const box=document.createElement('pre');box.id='selfTestResult';box.style='position:fixed;inset:18px;z-index:99999;background:#fff0ef;color:#900;padding:18px;font:13px/1.6 ui-monospace;white-space:pre-wrap';box.textContent=report.join(String.fromCharCode(10))+String.fromCharCode(10)+'ERROR '+(e.stack||e);document.body.append(box)}
  finally{
    const testIds=[...createdTestIds,...importedTestIds];
    if(testIds.length){state.nodes=state.nodes.filter(x=>!testIds.includes(x.id));state.links=state.links.filter(p=>!testIds.includes(p[0])&&!testIds.includes(p[1]));save();render()}
    closeContextPanels();
  }
}
try{const params=new URLSearchParams(location.search);if(params.has('cleanup-tests'))cleanupAutomatedArtifacts();if(params.get('mode')==='advanced')workspaceMode='advanced';if(params.get('expand')==='model'){selected='model';nodeBy('model').expanded=true}bind();bindAgentUI();render();loadModelSources();if(params.has('context-demo'))setTimeout(()=>showCanvasContextMenu({clientX:760,clientY:330,target:$('#canvas')}),180);if(params.has('picker-demo'))setTimeout(()=>{contextState={x:760,y:330,nodeId:null};showNodePicker(768,338)},180);if(location.search.includes('selftest'))setTimeout(selfTest,100)}catch(e){document.body.insertAdjacentHTML('beforeend','<pre id="workbenchError" style="position:fixed;inset:0;background:#fff;color:#900;z-index:99999;padding:20px;white-space:pre-wrap">'+String(e&&e.stack||e)+'</pre>');console.error(e)}
