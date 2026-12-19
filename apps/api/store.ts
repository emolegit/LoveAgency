import type { RecordData, Page, Stats } from "../../packages/shared.js";
export interface Store {
  list(
    admin: boolean,
    offset: number,
    limit: number,
    q: string,
  ): Promise<Page<RecordData>>;
  get(id: number): Promise<RecordData | null>;
  save(data: RecordData, actor: string): Promise<RecordData>; // id=0 version=0 insert, increment version; conflict throw {statusCode:409}
  remove(id: number, actor: string): Promise<void>; // also deletes photos
  putPhoto(key: string, bytes: Buffer): Promise<void>;
  readPhoto(key: string): Promise<Buffer | null>;
  deletePhoto(key: string): Promise<void>;
  count(event: "views" | "orders"): Promise<void>;
  stats(): Promise<Stats>;
}
