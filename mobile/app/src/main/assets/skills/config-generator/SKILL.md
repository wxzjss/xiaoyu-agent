---
name: config-generator
description: 配置表生成技能。生成符合 JSON Schema 规范的配置文件， 支持物品、关卡、角色等游戏数据的结构化配置。
hidden: true
source: workbuddy-merge
---

【运行前提】依赖 Godot 引擎与 godot-mcp 外部工具链；本机没装 Godot 或没连神器(mcp)时只能给代码说明，不要假装已跑通导出。

# 配置表生成技能

生成结构化的 JSON 配置文件，实现逻辑与数值分离。

## 配置表系统架构

```
config/
├── schemas/                  # JSON Schema 定义
│   ├── base_schema.json      # 基础类型定义
│   ├── items.schema.json
│   ├── levels.schema.json
│   ├── characters.schema.json
│   ├── enemies.schema.json
│   ├── skills.schema.json
│   ├── dialogues.schema.json
│   └── quests.schema.json
│
├── data/                     # 实际配置数据
│   ├── items.json
│   ├── levels.json
│   ├── characters.json
│   ├── enemies.json
│   ├── skills.json
│   ├── dialogues.json
│   └── quests.json
│
└── validator/                # 验证工具
    └── config_validator.gd
```

---

## Schema 定义

### 基础 Schema (base_schema.json)

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "base_schema.json",
  "definitions": {
    "id": {
      "type": "string",
      "pattern": "^[a-z][a-z0-9_]*$",
      "minLength": 1,
      "maxLength": 64
    },
    "localized_string": {
      "type": "object",
      "properties": {
        "key": { "type": "string" },
        "default": { "type": "string" }
      },
      "required": ["key", "default"]
    },
    "resource_path": {
      "type": "string",
      "pattern": "^res://.*$"
    },
    "color": {
      "type": "string",
      "pattern": "^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$"
    },
    "vector2": {
      "type": "object",
      "properties": {
        "x": { "type": "number" },
        "y": { "type": "number" }
      },
      "required": ["x", "y"]
    },
    "vector3": {
      "type": "object",
      "properties": {
        "x": { "type": "number" },
        "y": { "type": "number" },
        "z": { "type": "number" }
      },
      "required": ["x", "y", "z"]
    },
    "range": {
      "type": "object",
      "properties": {
        "min": { "type": "number" },
        "max": { "type": "number" }
      },
      "required": ["min", "max"]
    }
  }
}
```

### 物品配置 Schema (items.schema.json)

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "items.schema.json",
  "title": "Items Configuration",
  "type": "array",
  "items": {
    "type": "object",
    "required": ["id", "name", "type"],
    "properties": {
      "id": {
        "$ref": "base_schema.json#/definitions/id",
        "description": "唯一标识符"
      },
      "name": {
        "$ref": "base_schema.json#/definitions/localized_string",
        "description": "物品名称"
      },
      "description": {
        "$ref": "base_schema.json#/definitions/localized_string",
        "description": "物品描述"
      },
      "type": {
        "type": "string",
        "enum": ["consumable", "equipment", "material", "quest", "key"],
        "description": "物品类型"
      },
      "subtype": {
        "type": "string",
        "description": "子类型（如装备的部位：weapon, helmet, armor...）"
      },
      "rarity": {
        "type": "integer",
        "minimum": 1,
        "maximum": 5,
        "default": 1,
        "description": "稀有度 1-5"
      },
      "icon": {
        "$ref": "base_schema.json#/definitions/resource_path",
        "description": "图标路径"
      },
      "model": {
        "$ref": "base_schema.json#/definitions/resource_path",
        "description": "3D 模型路径"
      },
      "stackable": {
        "type": "boolean",
        "default": true
      },
      "max_stack": {
        "type": "integer",
        "minimum": 1,
        "maximum": 9999,
        "default": 99
      },
      "price": {
        "type": "object",
        "properties": {
          "buy": { "type": "integer", "minimum": 0 },
          "sell": { "type": "integer", "minimum": 0 }
        }
      },
      "effects": {
        "type": "array",
        "items": { "$ref": "#/definitions/effect" }
      },
      "requirements": {
        "type": "object",
        "properties": {
          "level": { "type": "integer", "minimum": 1 },
          "stats": { "type": "object" }
        }
      },
      "stats": {
        "type": "object",
        "description": "装备提供的属性加成"
      },
      "tags": {
        "type": "array",
        "items": { "type": "string" }
      }
    },
    "allOf": [
      {
        "if": { "properties": { "type": { "const": "consumable" } } },
        "then": { "required": ["effects"] }
      },
      {
        "if": { "properties": { "type": { "const": "equipment" } } },
        "then": { "required": ["subtype", "stats"] }
      }
    ]
  },
  "definitions": {
    "effect": {
      "type": "object",
      "required": ["type", "value"],
      "properties": {
        "type": {
          "type": "string",
          "enum": ["heal_hp", "heal_mp", "buff", "debuff", "damage", "teleport", "summon"]
        },
        "value": { "type": "number" },
        "duration": { "type": "number", "default": 0 },
        "target": {
          "type": "string",
          "enum": ["self", "enemy", "ally", "all"],
          "default": "self"
        }
      }
    }
  }
}
```

### 关卡配置 Schema (levels.schema.json)

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "levels.schema.json",
  "title": "Levels Configuration",
  "type": "array",
  "items": {
    "type": "object",
    "required": ["id", "name", "scene_path"],
    "properties": {
      "id": {
        "$ref": "base_schema.json#/definitions/id"
      },
      "name": {
        "$ref": "base_schema.json#/definitions/localized_string"
      },
      "description": {
        "$ref": "base_schema.json#/definitions/localized_string"
      },
      "scene_path": {
        "$ref": "base_schema.json#/definitions/resource_path"
      },
      "chapter": {
        "type": "integer",
        "minimum": 1
      },
      "order": {
        "type": "integer",
        "minimum": 1
      },
      "unlock_requirements": {
        "type": "object",
        "properties": {
          "previous_level": { "type": "string" },
          "player_level": { "type": "integer" },
          "items_required": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "item_id": { "type": "string" },
                "amount": { "type": "integer" }
              }
            }
          }
        }
      },
      "enemies": {
        "type": "array",
        "items": {
          "type": "object",
          "properties": {
            "enemy_id": { "type": "string" },
            "count": { "$ref": "base_schema.json#/definitions/range" },
            "spawn_points": {
              "type": "array",
              "items": { "$ref": "base_schema.json#/definitions/vector3" }
            }
          }
        }
      },
      "rewards": {
        "type": "object",
        "properties": {
          "exp": { "type": "integer" },
          "gold": { "$ref": "base_schema.json#/definitions/range" },
          "items": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "item_id": { "type": "string" },
                "amount": { "type": "integer" },
                "drop_rate": { "type": "number", "minimum": 0, "maximum": 1 }
              }
            }
          }
        }
      },
      "time_limit": {
        "type": "integer",
        "description": "时间限制（秒），0 表示无限制"
      },
      "objectives": {
        "type": "array",
        "items": {
          "type": "object",
          "properties": {
            "type": {
              "type": "string",
              "enum": ["kill_all", "kill_count", "survive", "collect", "reach_point", "protect"]
            },
            "target": { "type": "string" },
            "count": { "type": "integer" },
            "optional": { "type": "boolean", "default": false }
          }
        }
      },
      "environment": {
        "type": "object",
        "properties": {
          "music": { "$ref": "base_schema.json#/definitions/resource_path" },
          "ambience": { "$ref": "base_schema.json#/definitions/resource_path" },
          "lighting": { "type": "string", "enum": ["day", "night", "dungeon", "custom"] }
        }
      }
    }
  }
}
```

### 角色配置 Schema (characters.schema.json)

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "characters.schema.json",
  "title": "Characters Configuration",
  "type": "array",
  "items": {
    "type": "object",
    "required": ["id", "name", "class", "base_stats"],
    "properties": {
      "id": { "$ref": "base_schema.json#/definitions/id" },
      "name": { "$ref": "base_schema.json#/definitions/localized_string" },
      "class": {
        "type": "string",
        "enum": ["warrior", "mage", "archer", "rogue", "healer"]
      },
      "description": { "$ref": "base_schema.json#/definitions/localized_string" },
      "portrait": { "$ref": "base_schema.json#/definitions/resource_path" },
      "model": { "$ref": "base_schema.json#/definitions/resource_path" },
      "base_stats": {
        "type": "object",
        "required": ["hp", "mp", "attack", "defense", "speed"],
        "properties": {
          "hp": { "type": "integer", "minimum": 1 },
          "mp": { "type": "integer", "minimum": 0 },
          "attack": { "type": "integer", "minimum": 1 },
          "defense": { "type": "integer", "minimum": 0 },
          "speed": { "type": "integer", "minimum": 1 },
          "critical_rate": { "type": "number", "minimum": 0, "maximum": 1 },
          "critical_damage": { "type": "number", "minimum": 1 }
        }
      },
      "growth_rates": {
        "type": "object",
        "description": "每级成长率",
        "properties": {
          "hp": { "type": "number" },
          "mp": { "type": "number" },
          "attack": { "type": "number" },
          "defense": { "type": "number" },
          "speed": { "type": "number" }
        }
      },
      "skills": {
        "type": "array",
        "items": {
          "type": "object",
          "properties": {
            "skill_id": { "type": "string" },
            "unlock_level": { "type": "integer" }
          }
        }
      },
      "equipment_slots": {
        "type": "array",
        "items": {
          "type": "string",
          "enum": ["weapon", "helmet", "armor", "gloves", "boots", "accessory1", "accessory2"]
        }
      }
    }
  }
}
```

### 敌人配置 Schema (enemies.schema.json)

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "enemies.schema.json",
  "title": "Enemies Configuration",
  "type": "array",
  "items": {
    "type": "object",
    "required": ["id", "name", "type", "stats"],
    "properties": {
      "id": { "$ref": "base_schema.json#/definitions/id" },
      "name": { "$ref": "base_schema.json#/definitions/localized_string" },
      "type": {
        "type": "string",
        "enum": ["normal", "elite", "boss", "miniboss"]
      },
      "model": { "$ref": "base_schema.json#/definitions/resource_path" },
      "

> 【续读·本技能全文较长】上面是前段，正文后半在同目录 references/full.md——需要细节时用 read_file 读它（路径：config-generator/references/full.md）。别因为没读全就说这技能不存在或缺步骤。
