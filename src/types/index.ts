export type UserRole = 'owner' | 'moderator' | 'user';
export type ChatType = 'direct' | 'group' | 'channel';

export interface PlusLook {
 tone:string;badge:string;banner:string;status:string;starts?:number;until:number;avatar:string;effect:string;revision?:number
}
export interface Profile {
  plus_number?:number;
  plus_style?:PlusLook;
  id: string;
  username: string;
  display_name: string;
  avatar_url?: string | null;
  bio?: string | null;
  role: UserRole;
  custom_title?: string | null;
  is_verified: boolean;
  has_vozdux_plus: boolean;
  is_hidden?: boolean;
  created_at: string;
  last_seen: string | null;
  last_seen_visibility?: 'all' | 'nobody';
  group_invite_visibility?: 'all' | 'contacts';
}

export interface ChatMember {
  id: string;
  chat_id: string;
  user_id: string;
  role: 'owner' | 'admin' | 'member';
  joined_at: string;
  last_read_at: string;
  profile?: Profile;
}

export interface GifMedia {
  provider: 'vozdux' | 'commons' | 'giphy';
  url: string;
  title: string;
  sourceUrl?: string;
  attribution?: string;
}

export interface Message {
  id: string;
  chat_id: string;
  sender_id: string;
  content: string | null;
  media_url?: string | null;
  media_type?: string | null;
  media_name?: string | null;
  media_size?: number | null;
  topic?: string;
  album_id?: string | null;
  is_poll?: boolean;
  is_secure?: boolean;
  effect?:string;
  decrypted?: boolean;
  poll?: {options:string[];counts:number[];mine:number|null};
  comments?: {id:string;user_id:string;content:string;created_at:string;author:{display_name:string}}[];
  is_silent?: boolean;
  gif?: GifMedia | null;
  forwarded_from_name?: string | null;
  is_system: boolean;
  created_at: string;
  expires_at: string;
  is_read: boolean;
  edited_at?: string | null;
  delivery_status?: 'queued' | 'sending' | 'failed';
  reply_to_id?: string | null;
  reply_quote?: string | null;
  reactions?: { emoji: string; count: number; reacted_by_me: boolean }[];
  reply_to?: {
    id: string;
    content: string | null;
    media_type?: string | null;
    sender?: Profile | null;
  } | null;
  sender?: Profile;
}

export interface Chat {
  id: string;
  type: ChatType;
  title?: string | null;
  description?: string | null;
  avatar_url?: string | null;
  created_by?: string | null;
  is_private?: boolean;
  is_saved?: boolean;
  rules?: string;
  admins_only?: boolean;
  my_role?: ChatMember['role'];
  can_pin?: boolean;
  can_edit_info?: boolean;
  pinned_message_id?: string | null;
  pinned_message_ids?: string[];
  created_at: string;
  updated_at: string;
  last_message?: Message | null;
  unread_count?: number;
  members?: ChatMember[];
  other_user?: Profile; // Для личных чатов (direct)
}

export interface ChatPreference {
  chat_id: string;
  pinned_at: string | null;
  archived_at: string | null;
  muted: boolean;
  marked_unread?: boolean;
  sound?: 'default' | 'soft' | 'none';
}

export type ChatFilter = 'all' | 'direct' | 'group' | 'channel' | 'unread' | 'archived';
