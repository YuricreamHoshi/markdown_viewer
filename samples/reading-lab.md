# 阅读实验室

用来核对代码折叠、宽表和长章节定位。

## 技术内容联读

### 长代码

```ts
export function greet(name: string) {
	const prefix = "hello";
	return `${prefix} ${name}`;
}

const endpoint = "https://api.example.test/v1/projects/alpha/workspaces/review/documents/12345/sections/summary?include=references,reviewers,revisions&sort=updated";
export function line03() { return 3; }
export function line04() { return 4; }
export function line05() { return 5; }
export function line06() { return 6; }
export function line07() { return 7; }
export function line08() { return 8; }
export function line09() { return 9; }
export function line10() { return 10; }
export function line11() { return 11; }
export function line12() { return 12; }
export function line13() { return 13; }
export function line14() { return 14; }
export function line15() { return 15; }
export function line16() { return 16; }
export function line17() { return 17; }
export function line18() { return 18; }
export function line19() { return 19; }
export function line20() { return 20; }
```

### 参数表

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| model | string | 是 |  | 模型名称 |
| stream | boolean | 否 | false | 是否流式返回 |
| timeout | number | 否 | 30 | 超时秒数 |

### 服务端配置

| 参数 | 类型 | 单位 | 默认值 | 最小值 | 最大值 | 生效阶段 | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| timeout | integer | ms | 1 | 1 | 8 | 读取时 | 请求超时，超出范围时使用默认值 |
| retry | integer | 次 | 2 | 1 | 16 | 启动时 | 失败重试，超出范围时使用默认值 |
| delay | integer | ms | 4 | 1 | 32 | 读取时 | 重试间隔，超出范围时使用默认值 |
| cache | integer | MB | 8 | 1 | 64 | 启动时 | 缓存容量，超出范围时使用默认值 |
| ttl | integer | s | 16 | 1 | 128 | 读取时 | 缓存期限，超出范围时使用默认值 |
| threads | integer | 个 | 32 | 1 | 256 | 启动时 | 并发线程，超出范围时使用默认值 |
| queue | integer | 条 | 64 | 1 | 512 | 读取时 | 排队长度，超出范围时使用默认值 |
| batch | integer | 条 | 128 | 1 | 1024 | 启动时 | 批次大小，超出范围时使用默认值 |
| page | integer | 条 | 256 | 1 | 2048 | 读取时 | 分页大小，超出范围时使用默认值 |
| idle | integer | s | 512 | 1 | 4096 | 启动时 | 空闲超时，超出范围时使用默认值 |
| buffer | integer | KB | 1024 | 1 | 8192 | 读取时 | 缓冲区，超出范围时使用默认值 |
| size | integer | MB | 2048 | 1 | 16384 | 启动时 | 响应大小，超出范围时使用默认值 |

### 文档解析

```mermaid
flowchart LR
  Reader[读取文件] --> Parser[解析内容] --> Preview[预览]
```

```plantuml
@startuml
actor Reader
Reader -> Viewer: Open local document
Viewer --> Reader: Preview
@enduml
```

### 大图与缺图

![文档预览流程](images/preview-flow.svg)

![此图片故意缺失，用于验证后续内容仍可阅读](images/missing-lab-image.png)

## 后文章节

继续向下阅读。
