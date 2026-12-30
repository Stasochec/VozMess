import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface SettingsState {
  // Notifications & Sounds
  soundEnabled: boolean;
  sendSoundEnabled: boolean;
  desktopNotifications: boolean;
  notificationPreview: boolean;

  // Appearance & Chat
  fontSize: 'sm' | 'md' | 'lg';
  saveData:boolean;
  oneHand:boolean;
  sendOnEnter: boolean;
  wallpaper: 'default' | 'plain' | 'warm' | 'dots';
  accent: 'orange' | 'amber' | 'coral';
  density: 'normal' | 'compact' | 'comfortable';
  folders: Record<string, ChatFolder[]>;
  setWallpaper: (value: SettingsState['wallpaper']) => void;
  setAccent: (value: SettingsState['accent']) => void;
  setDensity: (value: SettingsState['density']) => void;
  setFolders: (accountId: string, folders: ChatFolder[]) => void;


  // Actions
  setSoundEnabled: (v: boolean) => void;
  setSendSoundEnabled: (v: boolean) => void;
  setDesktopNotifications: (v: boolean) => void;
  setNotificationPreview: (v: boolean) => void;
  setFontSize: (v: 'sm' | 'md' | 'lg') => void;
  setSendOnEnter: (v: boolean) => void;
  clearCache: () => void;
}

export interface ChatFolder { rule?:string; id: string; name: string; chatIds: string[] }

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      soundEnabled: true,
      sendSoundEnabled: true,
      desktopNotifications: false,
      notificationPreview: true,

      fontSize: 'md',
      saveData:false,oneHand:false,
      sendOnEnter: true,
      wallpaper: 'default',
      accent: 'orange',
      density: 'normal',
      folders: {},
      setWallpaper: wallpaper => set({ wallpaper }),
      setAccent: accent => set({ accent }),
      setDensity: density => set({ density }),
      setFolders: (accountId, folders) => set(state => ({ folders: { ...state.folders, [accountId]: folders } })),


      setSoundEnabled: (soundEnabled) => set({ soundEnabled }),
      setSendSoundEnabled: (sendSoundEnabled) => set({ sendSoundEnabled }),
      setDesktopNotifications: (desktopNotifications) => set({ desktopNotifications }),
      setNotificationPreview: (notificationPreview) => set({ notificationPreview }),

      setFontSize: (fontSize) => set({ fontSize }),
      setSendOnEnter: (sendOnEnter) => set({ sendOnEnter }),


      clearCache: () => {
        // Clear non-essential cached items while keeping auth credentials
        const url = localStorage.getItem('vozdux_supabase_url');
        const key = localStorage.getItem('vozdux_supabase_key');
        const token = localStorage.getItem('vozduxan_auth_token');

        sessionStorage.clear();

        if (url) localStorage.setItem('vozdux_supabase_url', url);
        if (key) localStorage.setItem('vozdux_supabase_key', key);
        if (token) localStorage.setItem('vozduxan_auth_token', token);
      },
    }),
    {
      name: 'vozduxan_settings_storage',
    }
  )
);
