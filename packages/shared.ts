export type Profile = {
  id: number;
  name: string;
  age: number;
  city: string;
  summary: string;
  description?: string;
  height?: number;
  interests: string[];
  photos: string[];
};
export type RecordData = Profile & {
  status: "draft" | "review" | "approved" | "published" | "hidden" | "revoked";
  adult: boolean;
  consent: boolean;
  position: number;
  version: number;
};
export type Page<T> = { items: T[]; total: number };
export type Stats = {
  views: number;
  orders: number;
  published: number;
  total: number;
};
