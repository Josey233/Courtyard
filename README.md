# 庭院 Courtyard

我想让 ChatGPT、Gemini 和 DeepSeek 在同一个群里聊天，就做了这个 Windows 客户端。

平时跟其中一个聊到一半，想听听另一个的意见，直接在群里 @ 它就行，省得来回复制聊天记录。每个角色用哪个模型、叫什么、怎么说话，都可以自己设。

[下载 Windows 便携版](https://github.com/Josey233/Courtyard/releases/latest/download/Courtyard-1.1.0-win-x64.zip) · [使用手册](docs/GUIDE.md)

![两个角色在群里聊下午茶](docs/chat.png)

## 怎么用

解压整个压缩包，双击 **庭院.exe**，点「启动服务并进入聊天」。

先到「连接」里填 API 地址和密钥，选好模型。再去「角色」里建两个人物，回到「聊天」把他们加进同一个群。要是同一家服务商提供了好几个模型，填一次密钥就够了。

庭院本身不带模型。用云端 API 的话，群里几个人各回一句，就要分别调用几次，费用按服务商的价格算。电脑上已经装了 Ollama 或 LM Studio 的话，也可以直接接本地模型。

## 跑团

群聊右上角有个面具按钮，点开就是「情景模拟」。

比如队伍分头行动，你带两个人进了屋，另外一个人在外面看门。看门的那位听不到屋里的谈话，等你们会合了才会接着聊。要是程序弄错了谁在哪儿，点一下在场人数就能改。

想让 AI 主持的话，开局后给 GM 选个模型。它会接着往下讲，决定这轮该谁说话。说一句「游戏结束」，群里就恢复正常了。这局编出来的事也不会写进日常记忆。

![画册里的玫瑰茶会](src/art/picnic.png)

## 聊天记录

默认放在程序旁边的 `数据` 文件夹里。聊天和记忆是明文，想把庭院分享给朋友的话，发上面的下载链接就好。

用云端模型时，相关对话会发给服务商。走中转站的话，中转站也能看到。记忆可以在「记忆」页查看、修改和删除。

## 从源码构建

在 Windows x64 上装好 Node.js 24 LTS 和 npm，打开项目目录，在 PowerShell 里运行下面的命令。打包时会自动下载 Electron。

```powershell
$env:ELECTRON_SKIP_BINARY_DOWNLOAD = '1'
npm.cmd ci --ignore-scripts
npm.cmd run check
npm.cmd test
npm.cmd run package
```

打包完成后，程序在 `运行\庭院.exe`。如果还要生成便携版 ZIP，先关掉测试程序，再运行下面两条命令。

```powershell
npm.cmd run desktop -- 1
node scripts/archive.mjs
```

发布时请用脚本生成的 ZIP，别把自己用过的运行目录一起打包。

## 鸣谢与许可

角色设计参考了 **ZipZipPipe** 的 AI 拟人作品，鲸鱼娘「溟月」的原型来自 **上善无形**。庭院借助 AI 重新绘制了角色表情和场景。

程序代码采用 [MIT 许可](LICENSE)。插画限非商业使用，鲸鱼娘相关改作采用 CC BY-NC-SA 4.0。分享图片时请保留署名，详见 [美术使用说明](ARTWORK.md)。

[参与开发](CONTRIBUTING.md) · [反馈安全问题](SECURITY.md)
