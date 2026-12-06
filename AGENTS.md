# Vibe Learning：给维护它的 AI 看

新开一个会话，先读这一页：产品是什么、怎么运转、改东西要守的规矩。在这个目录里开会话，Claude Code 会自动读到它（`CLAUDE.md` 引用了它），Codex 也会读。给人看的说明在 `README.md`；页面和回答为什么是现在这样，在 `docs/design.md`。

**本机如果有 `local/` 文件夹**（不进 git），里面是维护者自己的笔记，先读 `local/NOTES.md`，它补充、也优先于这一页。

学习者用中文，回复也用中文，用大白话，少用缩写和行话。

## 一分钟了解

一个在自己电脑上运行的学习小产品。学习者在首页写一句想学的，AI 回答，每个回答配一张 AI 自己画的图（SVG），帮他在脑子里搭起模型；讲的是有先后的事，这张图分几页亮出来，边讲边画：每页出一个变化，讲它的话就画在图里、挨着它（`answer-spec.md`「一步步翻」）。回答里哪段没懂，选中它接着问，问答挂在旁边的备注里，备注还能展开成整页；左边的目录、顶上的地图记着一路是怎么问下来的。想检查自己懂没懂，点白框右上角的图标开一页复述，用自己的话讲，AI 把他讲的模型画出来、和正确的对比、改正；改好的图可以收进首页的「思维模型」。

```
浏览器里的页面  ⇄  serve.mjs（本机服务，127.0.0.1:4178）  ⇄  claude -p（学习者自己的 Claude Code 登录和额度）
                         │
                  ~/.vibe-learning/<项目>/：topic.json、data/qa/<id>.json、files/
```

- **装**：`install.sh` 把这个文件夹放到 `~/.claude/skills/vibe-learning/`（它本身就是一个 Claude Code skill，`SKILL.md` 在根目录），没有合适的 Node 就下载一份放进 `~/.vibe-learning/_node/`，再运行 `setup.mjs`：做 Mac 图标、桌面放快捷方式、打开首页。再运行一次 `install.sh` 就是更新。
- **打开**：点「Vibe Learning」图标，或者 `node serve.mjs`，两者一样：服务没开就在后台开起来，再在浏览器里打开首页 `http://127.0.0.1:4178/`。服务一直开到关机。在 Claude Code 里打 `/vibe-learning` 也行（照 `SKILL.md` 打开图标）。
- **开新项目**：首页写一句话 → `POST /api/new` 建好 `<项目>/topic.json`（带 `preparing`）→ 页面跳到 `/<项目>/?ask=<原话>`，自己开始回答这句话。同时服务在后台（`prepareTopic`）照 `topic-spec.md` 让 AI 起标题、写底稿、找资料、想几个接着问的问题，写回 `topic.json`；页面发现它变了，不刷新就换上新标题。
- **提问**：`template.html` 里的 `buildPrompt()` 把材料拼成一条消息：学习者是谁、项目、资料在哪、底稿、`answer-spec.md` 全文、这一页是怎么一路长出来的、这一页最近 5 个问答、是不是在备注卡片里问的、问题本身。发到 `api/ask`，服务用 `runAgent()` 起 `claude -p`（Opus，思考力度 high）。回答是一行一个 JSON（文字块、图块），服务边收边转给页面，页面边收边画，写完存成 `data/qa/<id>.json`。 `api/ask` 回的是一行一行的 JSON：开头和之后每 15 秒一行 `{"ping":true}`（第一行带 `stall`：页面多久没收到任何东西就算连接断了，默认 60 秒；页面只在见过 ping 之后才盯：旧服务不发 ping，想很久不出声是正常的；显示「连接断了」，问题留在输入框；`VIBE_LEARNING_ASK_PING_MS=0` 关掉 ping，只用来测），`delta`、`status`，最后一行 `done` 或 `error`。一次回答最长跑 15 分钟（环境变量 `VIBE_LEARNING_ASK_LIMIT_SEC`），到了就停掉并回 `error: timeout`；连接断了或到上限，服务日志里写一行 `ask cancelled: connection closed after Ns` / `ask stopped: reached the Ns limit`。
- **AI 能碰什么**：能上网查；默认只读得到这个项目的文件夹和 `sources` 里写的路径（数据目录的 `settings.json` 里 `readAnywhere: true` 时整台电脑都读得到）；只能往项目的 `files/` 里写；不能运行命令。见 `serve.mjs` 的 `CLAUDE_TOOLS`。
- **页面自己更新**：开着的页面每两秒问一次 `api/rev`。`template.html`、`home.html`、`answer-spec.md` 改了就刷新；`topic.json` 变了就重新取项目信息。

## 换成别的 AI（Codex 等）

只有 `serve.mjs` 的 `startAgent()` 在调 `claude -p`：输入是一段文字（提示词），输出要边写边交出文字（`onDelta`），查资料时报个状态（`onStatus`），最后给出全文。换成别的命令行 AI，改这一个函数，再照 `CLAUDE_TOOLS` 的意思给它同样的权限（能上网、只读项目文件夹、只写 `files/`、不能运行命令）。画图的质量要实际问几个问题看看，回答格式在 `answer-spec.md`。

## 文件

| 文件 | 用途 |
|---|---|
| `SKILL.md` | Claude Code 的 skill：打开、我想学 X、更新、能读整台电脑、出问题、卸载 |
| `install.sh` | 安装和更新（Mac）：下载到 `~/.claude/skills/vibe-learning/`、找或下载 Node、运行 `setup.mjs` |
| `setup.mjs` | 装好以后做的事：检查 Claude Code、做图标、桌面快捷方式、打开首页，最后打印给用户的几句用法 |
| `serve.mjs` | 本机服务，也是命令行：`node serve.mjs` 打开首页，`node serve.mjs <项目>` 打开某个项目，`stop` 关掉，`run` 前台运行。首页、开新项目（后台开题）、学习页、存取问答、提问都在这里 |
| `actions.mjs` | 回答后面「接下来」里的动作：读学习者数据目录的 `actions.json`、运行（command、file、webhook 三种）、写进回答格式的那一段。格式写在文件开头 |
| `examples/` | 动作的例子：`actions.multica.json`、`multica-passage.mjs`（把选中的一段字建成一个 Multica 工单，带上问题、回答、课的地址）和 `multica-plan.mjs`（把「拆成几步」建成 Multica 的父工单加分阶段的子工单，项目和标签在 `run.env` 里设，`VL_DRY_RUN=1` 只说不建） |
| `check-actions.mjs` | `node check-actions.mjs`：查 `actions.json` 的读取、动作的运行、`/api/act` 认不认没登记的东西（另起一个服务，端口 4189） |
| `check-ask.mjs` | `node check-ask.mjs`：查提问这条线（另起一个服务，端口 4188，假的 `claude`）：`api/ask` 的 ping、一次回答的时间上限、断开和到上限在日志里写一行、页面在服务冻住后显示「连接断了」（要 Chrome，用它的调试接口） |
| `render.mjs` | 现场把 `topic.json` 和回答格式填进 `template.html`；首页的项目列表；检查一个项目的数据格式 |
| `template.html` | 学习页，所有项目共用，不为某个项目改它。AI 画的 SVG 在这里清理（去掉脚本和外部资源、给 id 加前缀）后放进页面 |
| `home.html` | 首页：开新项目、学过的项目、收进来的思维模型 |
| `answer-spec.md` | 回答格式：页面上的 AI 每次都照它答 |
| `topic-spec.md` | 开题：新项目建好后，后台的 AI 照它起标题、写底稿、想接着问的问题 |
| `schema.md` | 数据目录、`topic.json`、`data/qa/` 的格式 |
| `check.mjs` | `node check.mjs <项目目录>`：查数据格式，再用无头 Chrome 打开学习页，宽屏、中等窗口、大屏、手机各一次，把各项交互都点一遍 |
| `e2e.mjs` | `node e2e.mjs <服务地址> <一句话> <截图目录>`：用 Chrome 调试协议按真实时间走一遍「首页写一句话 → 跳进新项目 → 等回答写完」，会真的花一次回答的额度 |
| `mac/make-app.mjs` | `node mac/make-app.mjs [文件夹]`：做「Vibe Learning.app」，点它等于运行 `node serve.mjs`。应用里记着 node、这个文件夹的位置和做的时候的 PATH；每次打开从登录 shell 里取代理设置交给 claude。名字不要改：改了，用户桌面上的快捷方式会失效 |
| `mac/icon.svg`、`mac/icon.icns` | 应用的图标。改了 `icon.svg`，用无头 Chrome 截成 1024 的透明 PNG，`sips` 缩成各个尺寸，`iconutil` 生成 `icon.icns`。图里不要自带阴影，系统会加 |
| `vendor/` | 页面用的开源库（marked、DOMPurify、KaTeX），服务从 `/_vendor/` 发给页面，不从 CDN 取 |
| `docs/design.md` | 设计记录 |
| `docs/learning-science.md` | 设计背后的研究证据 |
| `docs/images/` | `README.md` 里的截图 |

服务固定在 `127.0.0.1:4178`（`VIBE_LEARNING_PORT` 可改），数据目录 `~/.vibe-learning/`（`VIBE_LEARNING_HOME` 可改），见 `schema.md`。`serve.mjs`、`render.mjs` 改过以后再运行 `node serve.mjs`，会自动重启服务；`template.html`、`home.html`、`answer-spec.md` 改了不用重启，开着的页面两秒内自己刷新。

## 多语言

- 界面文字和给 AI 的语言设置都在 `locales/<语言>.json`：`zh-CN`（默认）和 `en`。语言怎么选：环境变量 `VIBE_LEARNING_LANG`，其次数据目录 `settings.json` 的 `lang`；每次打开页面现读，改了刷新就行。机制在 `i18n.mjs`。
- 代码里的中文原文就是键：`template.html`、`home.html`、`serve.mjs` 里写 `i18n('想学什么？')`，`zh-CN.json` 的 `ui` 留空（找不到的键原样显示），`en.json` 把它对到英文。带数字、名字的写 `i18n('第 {n} 集', { n })`；单复数在译文里写 `{ "one": …, "other": … }`；同一句中文要译成不同的话，键写成 `上下文|中文`。静态 HTML 里写 `{{中文}}`，开页面时换成译文。
- 给 AI 的话（`answer-spec.md`、`topic-spec.md`、`buildPrompt()` 里的几段）一直是中文，模型读得懂。别的语言靠 `prompt.system`（回答用什么语言）、`prompt.learner`、`prompt.narrow`，和 `prompt.specNote`（接在 `answer-spec.md` 后面，改掉里面「一个汉字宽约等于字号」「用中文文件名」这类只对中文成立的话）。给 AI 的话里的中文不要包进 `i18n()`。
- 加了新的界面文字，就在 `en.json` 里补译文，再跑 `node check-locales.mjs`（查缺的、多的、对不上的 `{名字}`）。`check.mjs` 用环境变量 `VIBE_LEARNING_LANG` 选语言，两种语言各跑一遍。
- 还没翻成英文的：安装脚本（`install.sh`、`setup.mjs`、`mac/`）、README 和 `docs/`、`console.warn` 和日志。

## 接下来和动作

- 每个回答最后，AI 多写一行 `{"t":"next",…}`（`answer-spec.md`「接下来」一节）：一个推荐的、最多再两个备选，只在这一页最后一个回答上显示，备注卡片和复述页不写。`ask` 点了就接着问；`action` 点了让服务去做。
- 动作是学习者自己登记的（数据目录 `actions.json`，见 `actions.mjs`），仓库里不认识任何具体的系统。AI 只看得到 id、按钮上的字和参数名，看不到怎么运行；页面也一样。服务运行时，问题和回答取自存下的问答，参数只留动作声明过的名字，值一律是字符串，从标准输入交给命令，不拼进命令行。点击就是确认，AI 自己不会触发任何动作。
- 页面把 AI 写的 `next` 先洗一遍（`cleanNext`）：没登记的动作丢掉、最多三项、没有 `q` 的 `ask` 丢掉。`check.mjs` 测这个，`check-actions.mjs` 测服务那一半。
- 点一下只告诉服务「哪个问答的第几块的第几项」；动作和参数以存下的那一项为准，做成以后服务把 `done` 记进问答，做过的、正在做的都不会再做第二遍。动作按钮在点之前就把 AI 写的参数值露在按钮下面。
- 「拆成几步」（`{"t":"plan",…}`，`answer-spec.md` 同名一节）：回答教的是要分几步去做的事时，AI 在「接下来」前面多写一块：目标加 3 到 6 步，每步有标题和 `check`（做到什么算完成）。页面上每步一个勾（默认都勾），按钮是登记的动作名加要建几步。点下去只告诉服务「哪个问答的第几块、勾了哪几步（下标）」；`plan` 里写的动作必须登记成 `"for": "plan"`，「接下来」里则不能用这种动作。
- plan 动作的命令拿到 `plan: { goal, parent, steps: [{ index, title, check, create, ticket }] }`，回 `{ parent, steps: [{ index, note, url }] }`。服务把每一步的工单记在 `steps[i].ticket`、父工单记在 `plan.parent`；中途失败也记下已经建好的，重试时命令看得到 `ticket` 和 `parent`，只建剩下的。命令没报告每一个要建的步骤就算失败。`"dry": true` 什么都不记。
- plan 动作的命令每建好一个工单就写一行到标准输出（每行是到那时为止的全部结果），最后一行为准；超时（`run.timeoutSec`，plan 默认 30 秒加每个要建的工单 15 秒）或中途失败，服务照样记下已经写出的。页面上建过工单的 plan 一直显示，没建过的只在这一页最后一个回答上显示；按钮上写明除了几步还要多建一个父工单。
- 选一段字交给动作（`"for": "passage"`）：学习者在回答里（不含问题）选了字，工具条上每个登记成 `passage` 的动作多一个按钮。点下去先开对话框，页面 `POST api/draft { qa, action, passage }`，服务用较快的模型（sonnet、medium、不给工具、自己的 system 提示 `DRAFT_SYSTEM`）照问题、回答、选中的字和动作的 `hint` 起草 `{ title, description }`（写不出 JSON 回 502 `no_draft`，页面就用选中的字当底稿）；学习者改完点创建，页面 `POST api/act { qa, action, passage, anchor: {start,end,text}, args: { title, description } }`。服务检查动作是登记成 `passage` 的，问题、回答、页面从存下的问答里取，不信页面传的；`args` 只收 title 和 description；命令拿到 `{ action, args, context, passage: { text } }`，回 `{ note, url }`。成没成都往 `<项目>/data/action-log.jsonl` 写一行；成了（不是试运行）并且 anchor 合格，就在问答的 `tickets` 里记 `{ start, end, text, at, action, title, note, url }`，页面照它在那一段画线（`.tk`），点开工单；地图里它是问题下面的一个节点（`.mtk`），地图右边一栏（`#map-side`）把所有工单列成小卡：编号是工单的链接，引用的那段点一下回到原文。同一段字同一个动作在做时再点被拒（409）。AI 不知道有这种动作（`actionsNote` 不写它），「接下来」和 plan 也不能用它，反过来 passage 不能用别的。
- 课页右边栏的工单小卡和评论：`qa.tickets[]`、`qa.comments[]{start,end,text,at,body,closed?}` 都由页面存（`closed` 只是收起，删除只去掉页面记录）；位置靠 `layoutRail()` 对齐引用的那段，悬停联动靠 `hotLink/clearHot`。改这块要跑 `check.mjs`（有工单、评论、关闭、删除、悬停、状态的步骤）。
- 工单状态（`sync`）：`actions.json` 里动作可加命令型 `sync`；服务 `POST api/sync` 把这个动作建过的编号（`qa.tickets[].note`、plan 的 `parent` 和每步 `ticket.note`）交给它，只收请求过的编号，状态写回 `status/statusAt`（plan 是 `parentStatus`、`steps[].ticket.status`），没变的不写、写前重读文件；命令失败只报错不改已有状态。页面在打开时、地图打开时（隔 60 秒以上）、点「刷新工单状态」时调用。例子 `examples/multica-sync.mjs`。
- 动作命令的设置（项目、标签这类）放在 `actions.json` 里这个动作的 `run.env`，不让 AI 决定：它看不到你的项目和标签，会编。
- 登记的动作会写进回答格式；`actions.json` 改了要刷新页面才生效（页面和 AI 看到的动作清单是打开页面时定的）。

## 改东西

- 对页面有意见，改 `template.html`；要改回答格式，改 `answer-spec.md`；改了数据结构，同时改 `schema.md`。改完对每个项目跑 `check.mjs`，有新交互就在 `check.mjs` 里加一项检查，并确认改之前的版本过不了这项检查。
- 想要的是少。加功能前先问学习者；页面上不放操作说明类的文字。`docs/design.md` 里记着试过、去掉了的东西。
- 回答格式和发给 AI 的材料里，不写要不要读文件、要不要上网查，让它自己安排。
- 改了 `serve.mjs` 或 `render.mjs`，服务又正开着（`curl --noproxy '*' 127.0.0.1:4178/__vl` 有回应、`code` 和现在的文件对不上），改完重启一次：打开「Vibe Learning」应用（`open -a "Vibe Learning"`），它发现代码变了会自己重启。页面会自己刷新，服务不会。
- 只在本地提交 git，推送前问学习者。提交说明、代码注释、文档会公开，不写学习者个人的事和他的原话。
- 定下来的设计决定，写进 `docs/design.md`，写清原因。

## 数据

- 学习者的问答和资料，不改不删，除非他要求。改数据前先看清 `data/qa/` 里有哪些文件、各是什么时候写的，他可能刚在页面上问过。
- 他对回答不满意（看不懂、太简略、太白话）：先找 `answer-spec.md` 里是哪一条让回答变成这样，改它。要重画已有的回答时，先把项目的 `data/` 和 `topic.json` 复制到数据目录下的 `_backup/<日期时间>-<项目>/`，再按新格式改写 `blocks`，问题和时间不动。
- 重画被备注引用过的回答：别的问答的 `anchor.text`、这个回答自己的 `marks`、`tickets` 里的 `text`，都是在这个回答里选中的原文，页面靠它找位置。重画后要在新回答里挑对应的那一段，改掉 `anchor` 的 `text`、`start`、`end`，再用 `check.mjs` 确认备注还对得上。

## 测试

- 截图只看得到静态画面，滚动、溢出、图有没有画出来靠 `check.mjs`。看效果用无头 Chrome 截图：`"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --screenshot=<文件> --window-size=1500,1000 --virtual-time-budget=6000 <地址>`。
- 要测真实的提问、开题，另起一个服务，用临时的数据目录和端口（`VIBE_LEARNING_HOME=<临时目录> VIBE_LEARNING_PORT=4188 node serve.mjs run`），测完删掉，别动学习者真实的数据。关这个测试服务用 `VIBE_LEARNING_PORT=4188 node serve.mjs stop`，不要用 `pkill -f "serve.mjs run"`：学习者自己的服务也是这条命令，会被一起关掉。
- 测安装：`VIBE_LEARNING_SOURCE=<本地文件夹> VIBE_LEARNING_DIR=<临时目录>/skill VIBE_LEARNING_HOME=<临时目录>/data VIBE_LEARNING_APP_DIR=<临时目录>/apps VIBE_LEARNING_DESKTOP=<临时目录>/desktop VIBE_LEARNING_NO_OPEN=1 bash install.sh`，不碰真的「应用程序」、桌面和 skill。
- 在 Claude Code 的 Bash 里测服务时，`curl` 加 `--noproxy '*'`，不然本机请求可能被转给代理。
