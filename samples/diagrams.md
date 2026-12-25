# 图表示例

返回 [首页](./index.md)

## Mermaid

```mermaid
flowchart LR
  Open[打开文件] --> Render[渲染预览]
  Render --> Jump[文档跳转]
```

## PlantUML

```plantuml
@startuml
actor User
User -> Viewer: 打开 md
Viewer -> PlantUML: 渲染图表
@enduml
```
