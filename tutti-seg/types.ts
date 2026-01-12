
export interface UserProfile {
  id: string;
  name: string;
  photoBase64: string;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  event: string;
  status: 'SUCCESS' | 'FAILURE' | 'ALARM' | 'SYSTEM';
}

export enum SystemState {
  IDLE = 'IDLE',
  ARMED = 'ARMED',
  ALARM_GRACE = 'ALARM_GRACE',
  ALARM_ACTIVE = 'ALARM_ACTIVE',
  LOCKED = 'LOCKED'
}

export interface AppConfig {
  masterPin: string;
  graceTime: number; // 0-1000
  matchThreshold: number; // 0-100
  recovery: {
    motherName: string;
    petName: string;
    ownerDni: string;
  };
}
