import type { FeedItem, Member } from "../types";
import { feed, members } from "../data/mock";

export interface JicopsDataSource {
  listMembers(): Promise<Member[]>;
  listActivity(): Promise<FeedItem[]>;
  setLocationSharing(enabled: boolean): Promise<void>;
  updateActivity(activity: string, detail: string): Promise<void>;
}
// Replace this adapter with Supabase queries and realtime channels once connected.
export const mockDataSource: JicopsDataSource = {
  async listMembers() { return members; },
  async listActivity() { return feed; },
  async setLocationSharing() {},
  async updateActivity() {},
};
