# Shadowing Trainer MVP

一个本地优先的英语影子跟读训练网页应用，面向初学到中级学习者，重点是语流和节奏，而不是精细发音打分。

## 功能

- 三种训练模式：同步、延迟提示、分 chunk 跟读
- 支持内置英文示例语音，也支持导入本地音频
- 支持 0.7x、1.0x、1.2x 播放速度
- 录制用户跟读音频
- 绘制原音和用户波形
- 根据音量包络估算整体提前或延迟
- 标记疑似停顿、错位
- 使用 localStorage 保存学习记录

## 运行

直接双击 `index.html` 可以打开页面。

如果浏览器限制麦克风权限，请在 PowerShell 里运行：

```powershell
powershell -ExecutionPolicy Bypass -File .\run-local.ps1
```

然后访问：

```text
http://localhost:5173/
```

## MVP 说明

当前版本完全前端运行，没有后端。内置语音使用浏览器的 SpeechSynthesis 播放，原音波形和对齐分析使用前端生成的参考节奏波形；导入音频时会使用真实音频波形做对比。后续可以接入浏览器 SpeechRecognition 或本地 ASR 来实现更准确的词级漏词检测。
