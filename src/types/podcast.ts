export type VoiceName = 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';

export type ShowStyle = 'casual' | 'debate' | 'tech' | 'manzai';

export type HostId = 'A' | 'B';

export type SpeakerRole = HostId | 'director' | 'listener';

export type BroadcastPhase =
  | 'OFF_AIR'
  | 'CONNECTING'
  | 'OPENING'
  | 'TALK'
  | 'ENDING'
  | 'ENDED';

export interface HostConfig {
  id: HostId;
  name: string;
  persona: string;
  voice: VoiceName;
}

export interface PodcastConfig {
  topic: string;
  style: ShowStyle;
  hostA: HostConfig;
  hostB: HostConfig;
}

export interface TranscriptEntry {
  id: string;
  speaker: SpeakerRole;
  speakerName: string;
  text: string;
  elapsedSec: number;
  isFinal: boolean;
  timestamp: number;
}

export interface VoiceOption {
  value: VoiceName;
  label: string;
  timbre: string;
}

export interface ShowStyleOption {
  value: ShowStyle;
  label: string;
  subtitle: string;
  hostARole: string;
  hostBRole: string;
}

export const VOICE_OPTIONS: VoiceOption[] = [
  { value: 'Kore', label: 'Kore', timbre: 'クリア・華やか' },
  { value: 'Charon', label: 'Charon', timbre: '低音・落ち着き' },
  { value: 'Puck', label: 'Puck', timbre: '軽快・ポップ' },
  { value: 'Fenrir', label: 'Fenrir', timbre: '力強い・熱血' },
  { value: 'Zephyr', label: 'Zephyr', timbre: '爽やか・自然' },
];

export const SHOW_STYLES: ShowStyleOption[] = [
  {
    value: 'casual',
    label: 'ゆる雑談',
    subtitle: '深夜ラジオ風の脱力トーク',
    hostARole: 'テンション高めに話を振る進行役',
    hostBRole: 'ゆるく相槌を打ちつつ絶妙な視点で返す相方',
  },
  {
    value: 'debate',
    label: 'ガチ討論',
    subtitle: '賛成・反対の白熱ディベート',
    hostARole: '推進・肯定派として勢いよく主張する論客',
    hostBRole: '慎重・反対派として鋭く反論するディベーター',
  },
  {
    value: 'tech',
    label: 'テックニュース解説',
    subtitle: '最新トレンドを噛み砕き解説',
    hostARole: 'リスナー目線で素朴な疑問を投げかけるキャスター',
    hostBRole: '本質と未来予測をわかりやすく解説するアナリスト',
  },
  {
    value: 'manzai',
    label: '漫才風',
    subtitle: 'ボケとツッコミの高速掛け合い',
    hostARole: '予想外のボケを連発するハイテンションなボケ担当',
    hostBRole: 'テンポよくキレのあるツッコミを入れるツッコミ担当',
  },
];

export const TOPIC_PRESETS: string[] = [
  'AIは人間の仕事を奪う？',
  'きのこ vs たけのこ最終決戦',
  '深夜コンビニの最強フード',
  '2030年の働き方',
  '宇宙人に最初に食べさせたい日本食',
];

export const DEFAULT_PODCAST_CONFIG: PodcastConfig = {
  topic: TOPIC_PRESETS[0],
  style: 'casual',
  hostA: {
    id: 'A',
    name: 'ミナ',
    persona: '好奇心旺盛でテンポよく番組を回すメインMC。リアクションが大きく場を明るくする。',
    voice: 'Kore',
  },
  hostB: {
    id: 'B',
    name: 'ケンジ',
    persona: '落ち着いた低音ボイスで核心を突くコメンテーター。ユーモアと鋭いツッコミが持ち味。',
    voice: 'Charon',
  },
};

export type ClientToServerMessage =
  | { type: 'start'; config: PodcastConfig }
  | { type: 'stop' }
  | { type: 'playback_complete'; host: HostId; turnId: number }
  | { type: 'listener_start' }
  | { type: 'listener_audio'; data: string }
  | { type: 'listener_end' };

export type ServerToClientMessage =
  | { type: 'status'; phase: BroadcastPhase; message?: string }
  | { type: 'timer'; elapsedSec: number; remainingSec: number; phase: BroadcastPhase }
  | { type: 'floor_change'; speaker: SpeakerRole | null; turnId: number }
  | { type: 'audio'; host: HostId; data: string; turnId: number }
  | { type: 'turn_model_complete'; host: HostId; turnId: number }
  | { type: 'bridge_activity'; from: HostId; to: HostId; bytes: number }
  | {
      type: 'transcript';
      speaker: SpeakerRole;
      speakerName: string;
      text: string;
      isFinal: boolean;
      elapsedSec: number;
      turnId: number;
    }
  | { type: 'director_cue'; text: string; elapsedSec: number }
  | { type: 'broadcast_ended'; reason: 'completed' | 'stopped' | 'error'; elapsedSec: number }
  | { type: 'error'; message: string; code?: string };
