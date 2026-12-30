# 实战项目教程范例

`展示如何用 [最终效果 + 分层实现 + 可运行代码] 带读者完成一个完整项目`

## 范例：用 FastAPI 写一个书签管理 API（仿真节选）

%% 标题策略：技术栈 + 项目产物 + "完整"，让读者知道能做完
%% 先给最终效果和接口清单，读者能判断是否值得投入时间

### 标题
> 用 FastAPI + SQLite 构建书签管理 API（完整教程）

### 最终效果

```markdown
## 完成后你能做什么

- `POST /bookmarks` 新增书签
- `GET /bookmarks?tag=python` 按标签筛选
- `DELETE /bookmarks/{id}` 删除
- 自带 `/docs` 交互式接口文档

## 技术栈

| 层 | 选型 | 为什么 |
|--|--|--|
| Web 框架 | FastAPI | 类型校验 + 自动文档 |
| 数据库 | SQLite | 零配置，单文件 |
| ORM | SQLModel | 模型与表结构一份代码 |
| 测试 | pytest + httpx | 不启服务也能测接口 |
```

%% 技术栈用表格写"为什么选"，不堆名词；读者关心的是取舍

### Step 1：项目初始化

```markdown
### Step 1：项目初始化

```bash
mkdir bookmark-api && cd bookmark-api
python -m venv .venv
source .venv/bin/activate
pip install fastapi sqlmodel uvicorn pytest httpx
```

新建 `app/main.py`：

```python
from fastapi import FastAPI

app = FastAPI(title="Bookmark API")

@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
```

运行 `uvicorn app.main:app --reload`，访问 `http://127.0.0.1:8000/health` 应返回 `{"status":"ok"}`。
```

%% 第一个功能必须最短可验证：先让 /health 通，再谈数据库

### Step 2：定义数据模型

```markdown
### Step 2：定义数据模型

```python
from sqlmodel import Field, SQLModel

class Bookmark(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    url: str
    title: str
    tag: str = "default"
```

在 `app/main.py` 里建表：

```python
from sqlmodel import Session, SQLModel, create_engine

engine = create_engine("sqlite:///bookmarks.db")
SQLModel.metadata.create_all(engine)
```

重启服务后，项目根目录出现 `bookmarks.db` 即成功。
```

%% 每一步都要有"文件 / 命令 / 预期产物"三件套

### Step 3：核心接口

```markdown
### Step 3：新增与查询

```python
from fastapi import Depends, HTTPException

def get_session():
    with Session(engine) as session:
        yield session

@app.post("/bookmarks", response_model=Bookmark)
def create(bookmark: Bookmark, session: Session = Depends(get_session)):
    session.add(bookmark)
    session.commit()
    session.refresh(bookmark)
    return bookmark

@app.get("/bookmarks", response_model=list[Bookmark])
def list_bookmarks(tag: str | None = None, session: Session = Depends(get_session)):
    query = select(Bookmark)
    if tag:
        query = query.where(Bookmark.tag == tag)
    return session.exec(query).all()
```

用 `curl -X POST http://127.0.0.1:8000/bookmarks -H 'Content-Type: application/json' \
-d '{"url":"https://fastapi.tiangolo.com","title":"FastAPI","tag":"python"}'` 新增一条，
再访问 `/bookmarks?tag=python` 应能查到。
```

### Step 4：写测试

```markdown
### Step 4：写测试

```python
from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)

def test_create_and_list():
    client.post("/bookmarks", json={"url": "https://example.com", "title": "Example"})
    res = client.get("/bookmarks")
    assert res.status_code == 200
    assert any(item["url"] == "https://example.com" for item in res.json())
```

运行 `pytest -q`，看到 `1 passed` 即成功。
```

%% 测试放在最后但不省略：完整项目教程要对"能跑"负责

### 部署与扩展方向

```markdown
## 部署

- 生产环境改用 PostgreSQL：把 `sqlite:///bookmarks.db` 换成 `postgresql+psycopg://...`
- 用 `uvicorn app.main:app --host 0.0.0.0 --port 8000` 起服务
- 前面挂 Nginx，开启 HTTPS

## 可以继续做的功能

- 用户体系与鉴权
- 标签重命名 / 批量删除
- 导入浏览器书签 HTML
```

## Quality Checklist

- [ ] 是否先给最终效果与接口清单？
- [ ] 每个 Step 是否有可运行代码与预期结果？
- [ ] 技术选型是否说明了"为什么"？
- [ ] 是否包含测试或自检手段？
- [ ] 部署与扩展方向是否具体可执行？
