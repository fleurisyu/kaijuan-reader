# 第三方组件与模型

开卷的 [MIT 许可证](LICENSE) 适用于项目自有代码和随项目提供的素材。安装的依赖及另行下载的模型保留各自的许可。

## 本机翻译

开卷使用 Hugging Face 的 [Transformers.js](https://github.com/huggingface/transformers.js) 4.3.2，按 [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0) 发布。运行依赖版本见 [package-lock.json](package-lock.json)。

语言模型由赫尔辛基大学 Helsinki-NLP 团队的 OPUS-MT 项目提供，ONNX Community 负责 ONNX 转换。开卷使用以下仓库的量化文件，未进一步修改权重。模型首次使用时单独下载，源代码包不包含权重。

| 方向 | 原始模型 | 使用的 ONNX 版本 | ONNX 仓库标注的许可 |
| --- | --- | --- | --- |
| 英译中 | [Helsinki-NLP/opus-mt-en-zh](https://huggingface.co/Helsinki-NLP/opus-mt-en-zh) | [onnx-community/opus-mt-en-zh](https://huggingface.co/onnx-community/opus-mt-en-zh/tree/4dc37afc6deb160f4c9048260d48019ee497658e) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| 中译英 | [Helsinki-NLP/opus-mt-zh-en](https://huggingface.co/Helsinki-NLP/opus-mt-zh-en) | [onnx-community/opus-mt-zh-en](https://huggingface.co/onnx-community/opus-mt-zh-en/tree/8e3032ebeebbacda779fe95efa64c03b962f83f3) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |

[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 允许商业使用。再分发时请保留适当署名、来源和许可链接，并标明更改。各项目作者未对开卷作出背书。

## 翻页效果

翻页时的纸张弯曲与明暗变化参考了 [StPageFlip](https://github.com/Nodlik/StPageFlip) 的设计思路。开卷使用自己的 Canvas 绘制代码和书页纹理。
