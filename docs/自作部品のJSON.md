# 自作部品の JSON

カタログに無い部品（手元のモータ、自分で組んだ電池パックなど）を足す方法は2つある。

1. **画面で作る**：詳細画面で部品を選び、値を書き換えてから、各部品の欄の下にある「この値を自作部品として保存」を押す。
2. **JSON を読み込む**：詳細画面のいちばん下「自作部品の読み書き」で JSON ファイルを読み込む。

自作部品はそのブラウザに保存される。「JSONで書き出す」で取り出せば、ほかの人に渡したり別の端末で読み込んだりできる。チーム全員に配るなら、`src/data/parts.json` に直接足してもよい（その場合は `id` に `custom-` を付けなくてよい）。

## 書き方

`src/data/parts.json` の部品と同じ書式。受け付ける形は次の3つ。

```json
{
  "motors": [ { ... } ],
  "inverters": [ { ... } ],
  "batteries": [ { ... } ]
}
```

```json
[
  { "kind": "motor", ... },
  { "kind": "battery", ... }
]
```

```json
{ "kind": "inverter", ... }
```

`id` は省略してよい。読み込むときに `custom-` で始まる id を付ける。`category` は `"kart"` か `"formula"`（省略すると `"kart"`）。`note`（説明）と `source`（出典の URL）は書いておくと画面に出る。

## 項目

### モータ（motors）

| 項目 | 必須 | 意味 |
| --- | --- | --- |
| `name` | ○ | 名前 |
| `type` |  | `"BLDC"`・`"PMSM"`・`"IM"`（省略すると PMSM） |
| `peakTorque_Nm` | ○ | 最大トルク [Nm] |
| `baseSpeed_rpm` | ○ | 基底回転数 [rpm]。最大トルクを出せる上限の回転数 |
| `maxSpeed_rpm` | ○ | 最高回転数 [rpm] |
| `ratedVoltage_V` | ○ | 定格電圧 [V]。電圧補正の基準 |
| `maxVoltage_V` | ○ | 許容電圧 [V] |
| `peakCurrent_A` | ○ | 最大トルク時の相電流 [Arms] |
| `efficiency` | ○ | 効率（0〜1） |
| `mass_kg` | ○ | 質量 [kg] |
| `noLoadSpeedPerVolt_rpmPerV` |  | 無負荷 Kv [rpm/V] |
| `torqueCurve` |  | 実測のトルク曲線 `[[回転数, トルク], …]`。回転数の小さい順 |

### インバータ（inverters）

| 項目 | 必須 | 意味 |
| --- | --- | --- |
| `name` | ○ | 名前 |
| `minInputVoltage_V` | ○ | 入力電圧の下限 [V]（不明なら 0） |
| `maxInputVoltage_V` | ○ | 入力電圧の上限 [V] |
| `maxCurrent_A` | ○ | 出力電流の上限 [Arms] |
| `efficiency` | ○ | 効率（0〜1） |
| `mass_kg` | ○ | 質量 [kg] |

### バッテリ（batteries）

| 項目 | 必須 | 意味 |
| --- | --- | --- |
| `name` | ○ | 名前 |
| `openCircuitVoltage_V` | ○ | 開放電圧 [V]（公称電圧 × 直列数） |
| `chargeVoltage_V` |  | 満充電電圧 [V]。電圧上限のチェックに使う |
| `minVoltage_V` | ○ | 放電終止電圧 [V] |
| `capacity_Ah` | ○ | 容量 [Ah] |
| `internalResistance_ohm` | ○ | 内部抵抗 [Ω] |
| `maxDischargeCurrent_A` | ○ | 最大放電電流 [A] |
| `mass_kg` | ○ | 質量 [kg] |

## 例

```json
{
  "motors": [
    {
      "name": "部室にあるBLDC（銘板から）",
      "type": "BLDC",
      "peakTorque_Nm": 20,
      "baseSpeed_rpm": 3000,
      "maxSpeed_rpm": 5000,
      "ratedVoltage_V": 48,
      "maxVoltage_V": 60,
      "peakCurrent_A": 200,
      "efficiency": 0.88,
      "mass_kg": 9,
      "note": "銘板の値。ピーク電流は推定"
    }
  ],
  "batteries": [
    {
      "name": "自作 LiFePO4 16S1P 50Ah",
      "openCircuitVoltage_V": 51.2,
      "chargeVoltage_V": 58.4,
      "minVoltage_V": 40,
      "capacity_Ah": 50,
      "internalResistance_ohm": 0.02,
      "maxDischargeCurrent_A": 100,
      "mass_kg": 20
    }
  ]
}
```

足りない値や範囲外の値（効率が 1 を超える、下限が上限以上など）があると、その部品は読み込まず、理由を画面に出す。
