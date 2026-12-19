// シミュレーション計算の入出力の型。画面（src/ui）には依存しない。
// 単位はフィールド名の接尾辞で示す（_V, _A, _Nm, _rpm, _kg, _m, _mm, _kW, _kmh, _ohm, _Ah）。

export type MotorType = "PMSM" | "BLDC" | "IM" | "DC";

export interface Motor {
  id: string;
  name: string;
  type: MotorType;
  /** 定トルク域の最大トルク [Nm] */
  peakTorque_Nm: number;
  /** 基底回転数（定トルク域→定出力域の境目）[rpm]。定格電圧での値 */
  baseSpeed_rpm: number;
  /** 最高回転数 [rpm]。定格電圧での値 */
  maxSpeed_rpm: number;
  /**
   * 任意：無負荷時の回転数定数 Kv [rpm/V]。与えた場合、電圧で決まる最高回転数を Kv×端子電圧 とし、
   * 機械的な最高回転数（maxSpeed_rpm）と小さい方を使う。省略時は最高回転数を「端子電圧/定格電圧」の比で下げる。
   */
  noLoadSpeedPerVolt_rpmPerV?: number;
  /** 定格電圧 [V]。電圧補正の基準 */
  ratedVoltage_V: number;
  /** 許容最大電圧 [V]。超えると警告 */
  maxVoltage_V: number;
  /** ピークトルク時の相電流 [Arms]。トルク定数 Kt = peakTorque / peakCurrent に使う */
  peakCurrent_A: number;
  /** 効率（第1段階は定数） */
  efficiency: number;
  /** 任意：連続で流せる相電流 [Arms]（熱で決まる。周回で実効値と比べる） */
  continuousCurrent_A?: number;
  /** 任意：ピーク（最大トルク・ピーク電流）を出し続けられる時間 [s] */
  peakDuration_s?: number;
  mass_kg: number;
  /**
   * 任意：カタログの最大トルク曲線 [[rpm, Nm], ...]（定格電圧での値、rpm昇順）。
   * 与えた場合は基底回転数・最高回転数のモデルの代わりにこれを線形補間で使う。
   */
  torqueCurve?: [number, number][];
  note?: string;
  /** 値の出典（URL） */
  source?: string;
}

export interface Inverter {
  id: string;
  name: string;
  /** 入力電圧範囲 [V] */
  minInputVoltage_V: number;
  maxInputVoltage_V: number;
  /** 出力電流上限（相電流）[Arms] */
  maxCurrent_A: number;
  /** 任意：連続で流せる出力電流 [Arms]（maxCurrent_A はピーク） */
  continuousCurrent_A?: number;
  /** 任意：ピーク電流を出し続けられる時間 [s] */
  peakDuration_s?: number;
  efficiency: number;
  mass_kg: number;
  note?: string;
  /** 値の出典（URL） */
  source?: string;
}

export interface Battery {
  id: string;
  name: string;
  /** 開放電圧 [V]（第1段階は直線加速中一定とみなす。セルの公称電圧×直列数を代表値とする） */
  openCircuitVoltage_V: number;
  /** 満充電電圧 [V]。インバータ・モータの電圧上限のチェックに使う（省略時は開放電圧） */
  chargeVoltage_V?: number;
  /** 放電終止電圧 [V]。端子電圧がこれを下回らないよう電流を制限する */
  minVoltage_V: number;
  capacity_Ah: number;
  /** パック全体の内部抵抗 [Ω] */
  internalResistance_ohm: number;
  /** 最大放電電流 [A] */
  maxDischargeCurrent_A: number;
  /** 任意：短時間なら流せる放電電流 [A]（パルス）。直線加速の最初の peakDuration_s 秒はこちらを上限にする */
  peakDischargeCurrent_A?: number;
  /** 任意：パルス放電を続けられる時間 [s]（省略時は加速の間ずっと） */
  peakDuration_s?: number;
  mass_kg: number;
  note?: string;
  /** 値の出典（URL） */
  source?: string;
}

export interface Vehicle {
  /** パワートレイン（モータ・インバータ・バッテリ）を除いた車体質量 [kg] */
  chassisMass_kg: number;
  driverMass_kg: number;
  /** 減速比 G（モータ回転数 / 車輪回転数） */
  gearRatio: number;
  /** 伝達効率（チェーン・ギア） */
  gearEfficiency: number;
  /** タイヤ外径 [mm] */
  tireDiameter_mm: number;
  /** 転がり抵抗係数 */
  rollingResistance: number;
  /** 空気抵抗係数 Cd */
  dragCoefficient: number;
  /** 前面投影面積 [m^2] */
  frontalArea_m2: number;
  /** タイヤと路面の摩擦係数 μ */
  tireFriction: number;
  /** 駆動輪にかかる荷重の割合（静止時）。1 なら企画書の式 μmg と同じ */
  drivenAxleLoadFraction: number;
  /** 任意：重心高 [m]。ホイールベースと両方あれば、加速中に後輪へ荷重が移る分をグリップに足す（後輪駆動） */
  cgHeight_m?: number | null;
  /** 任意：ホイールベース [m] */
  wheelbase_m?: number | null;
  /** 回転部を含めた等価質量係数。1 なら企画書の式と同じ */
  inertiaFactor: number;
}

/** 出力プロファイル（子ども用・大人用など）。null は制限なし */
export interface OutputProfile {
  id: string;
  name: string;
  /** モータ相電流の上限 [Arms] */
  motorCurrentLimit_A: number | null;
  /** モータトルクの上限 [Nm] */
  torqueLimit_Nm: number | null;
  /** バッテリ出力の上限 [kW]（大会規則の出力上限など） */
  batteryPowerLimit_kW: number | null;
  /** 車速の上限 [km/h] */
  speedLimit_kmh: number | null;
}

export interface SimSettings {
  /** 直線加速の距離 [m] */
  distance_m: number;
  /** 時間刻み [s] */
  dt_s: number;
  /** 打ち切り時間 [s] */
  maxTime_s: number;
  /** バッテリ電圧に応じて基底回転数・最高回転数を補正するか */
  voltageCorrection: boolean;
  airDensity: number;
  gravity: number;
}

export interface SimConfig {
  motor: Motor;
  inverter: Inverter;
  battery: Battery;
  vehicle: Vehicle;
  profile: OutputProfile;
  settings: SimSettings;
}

/** その時刻にモータトルクを決めた要因 */
export type LimitReason =
  | "torqueCurve" // モータの定トルク域（最大トルク）
  | "powerRegion" // モータの定出力域（回転数で頭打ち）
  | "overspeed" // 最高回転数に到達
  | "inverterCurrent"
  | "profileCurrent"
  | "profileTorque"
  | "batteryPower" // バッテリの放電電流・終止電圧
  | "profilePower"
  | "grip"
  | "speedLimit";

export interface SimSample {
  t: number; // [s]
  x: number; // [m]
  v: number; // [m/s]
  a: number; // [m/s^2]
  motorSpeed_rpm: number;
  motorTorque_Nm: number;
  motorCurrent_A: number;
  driveForce_N: number;
  resistForce_N: number;
  mechPower_kW: number;
  battPower_kW: number;
  battCurrent_A: number;
  battVoltage_V: number;
  energy_Wh: number; // バッテリから出た累積エネルギー
  limit: LimitReason;
}

export interface SimResult {
  samples: SimSample[];
  /** 指定距離に到達した時刻 [s]。打ち切り時間内に届かなければ null */
  timeToDistance_s: number | null;
  /** 区間内の最高車速 [km/h] */
  maxSpeedInRun_kmh: number;
  /** 十分長い直線での最高速（駆動力と走行抵抗の釣り合い）[km/h] */
  topSpeed_kmh: number;
  energy_Wh: number;
  peakBattCurrent_A: number;
  peakBattPower_kW: number;
  minBattVoltage_V: number;
  peakMotorCurrent_A: number;
  totalMass_kg: number;
  /** 時刻ごとの制限要因の割合（0〜1） */
  limitShare: Partial<Record<LimitReason, number>>;
  /** 0→N km/h のタイム [s] */
  zeroTo: { kmh: number; t_s: number | null }[];
}
