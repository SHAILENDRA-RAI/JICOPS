import { supabase } from "./client";

export type ChatConversation = {
  id: string;
  group_id: string;
  kind: "group" | "direct";
  title: string | null;
  created_by: string | null;
  member_a: string | null;
  member_b: string | null;
  created_at: string;
  updated_at: string;
};

export type ChatMessage = {
  id: string;
  conversation_id: string;
  group_id: string;
  sender_id: string;
  message_type: "text" | "image" | "audio" | "sticker";
  body: string | null;
  attachment_path: string | null;
  attachment_mime: string | null;
  attachment_size: number | null;
  mentions: string[];
  created_at: string;
  edited_at: string | null;
  deleted_for_everyone: boolean;
  reply_to_id: string | null;
};

export async function getOrCreateTeamChat(groupId: string): Promise<string> {
  const { data, error } = await supabase.rpc("jicops_get_or_create_team_chat", {
    p_group_id: groupId,
  });
  if (error) throw error;
  if (typeof data !== "string") throw new Error("The team chat could not be opened.");
  return data;
}

export async function getOrCreateDirectChat(groupId: string, otherProfileId: string): Promise<string> {
  const { data, error } = await supabase.rpc("jicops_get_or_create_direct_chat", {
    p_group_id: groupId,
    p_other_profile_id: otherProfileId,
  });
  if (error) throw error;
  if (typeof data !== "string") throw new Error("The private chat could not be opened.");
  return data;
}

export async function listChatConversations(groupId: string): Promise<ChatConversation[]> {
  const { data, error } = await supabase
    .from("chat_conversations")
    .select("id,group_id,kind,title,created_by,member_a,member_b,created_at,updated_at")
    .eq("group_id", groupId)
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as ChatConversation[];
}

export async function listChatMessages(conversationId: string, profileId: string): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from("chat_messages")
    .select("id,conversation_id,group_id,sender_id,message_type,body,attachment_path,attachment_mime,attachment_size,mentions,created_at,edited_at,deleted_for_everyone,reply_to_id")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(250);
  if (error) throw error;

  const rows = (data ?? []) as ChatMessage[];
  if (!rows.length) return [];
  const { data: hiddenRows, error: hiddenError } = await supabase
    .from("chat_message_user_deletions")
    .select("message_id")
    .eq("profile_id", profileId)
    .in("message_id", rows.map((message) => message.id));
  if (hiddenError) throw hiddenError;
  const hiddenIds = new Set((hiddenRows ?? []).map((row) => row.message_id as string));
  return rows.filter((message) => !hiddenIds.has(message.id)).reverse();
}

export async function listLatestChatMessages(conversationIds: string[]): Promise<ChatMessage[]> {
  if (conversationIds.length === 0) return [];
  const { data, error } = await supabase
    .from("chat_messages")
    .select("id,conversation_id,group_id,sender_id,message_type,body,attachment_path,attachment_mime,attachment_size,mentions,created_at,edited_at,deleted_for_everyone,reply_to_id")
    .in("conversation_id", conversationIds)
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) throw error;
  return (data ?? []) as ChatMessage[];
}

export async function insertChatMessage(input: {
  conversationId: string;
  groupId: string;
  senderId: string;
  messageType: ChatMessage["message_type"];
  body?: string | null;
  attachmentPath?: string | null;
  attachmentMime?: string | null;
  attachmentSize?: number | null;
  mentions?: string[];
  replyToId?: string | null;
}): Promise<ChatMessage> {
  const { data, error } = await supabase
    .from("chat_messages")
    .insert({
      conversation_id: input.conversationId,
      group_id: input.groupId,
      sender_id: input.senderId,
      message_type: input.messageType,
      body: input.body ?? null,
      attachment_path: input.attachmentPath ?? null,
      attachment_mime: input.attachmentMime ?? null,
      attachment_size: input.attachmentSize ?? null,
      mentions: input.mentions ?? [],
      reply_to_id: input.replyToId ?? null,
    })
    .select("id,conversation_id,group_id,sender_id,message_type,body,attachment_path,attachment_mime,attachment_size,mentions,created_at,edited_at,deleted_for_everyone,reply_to_id")
    .single();
  if (error) throw error;
  return data as ChatMessage;
}

export async function uploadChatAttachment(
  groupId: string,
  conversationId: string,
  profileId: string,
  file: File,
): Promise<string> {
  const extension = file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") ||
    (file.type.startsWith("audio/") ? "webm" : "jpg");
  const path = `${groupId}/${conversationId}/${profileId}/${crypto.randomUUID()}.${extension}`;
  const { error } = await supabase.storage.from("chat-media").upload(path, file, {
    contentType: file.type ? file.type.split(";")[0] : undefined,
    cacheControl: "3600",
    upsert: false,
  });
  if (error) throw error;
  return path;
}

export async function signChatAttachment(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from("chat-media").createSignedUrl(path, 60 * 60);
  if (error) throw error;
  return data.signedUrl;
}


export async function listPinnedChatMessageIds(conversationId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from("chat_message_pins")
    .select("message_id")
    .eq("conversation_id", conversationId)
    .order("pinned_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((row) => row.message_id as string);
}

export async function editChatMessage(messageId: string, body: string): Promise<void> {
  const { error } = await supabase.rpc("jicops_edit_chat_message", {
    p_message_id: messageId,
    p_body: body,
  });
  if (error) throw error;
}

export async function hideChatMessageForMe(messageId: string): Promise<void> {
  const { error } = await supabase.rpc("jicops_hide_chat_message_for_me", {
    p_message_id: messageId,
  });
  if (error) throw error;
}

export async function deleteChatMessageForEveryone(messageId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("jicops_delete_chat_message_for_everyone", {
    p_message_id: messageId,
  });
  if (error) throw error;
  return typeof data === "string" && data ? data : null;
}

export async function pinChatMessage(messageId: string): Promise<void> {
  const { error } = await supabase.rpc("jicops_pin_chat_message", {
    p_message_id: messageId,
  });
  if (error) throw error;
}

export async function unpinChatMessage(messageId: string): Promise<void> {
  const { error } = await supabase.rpc("jicops_unpin_chat_message", {
    p_message_id: messageId,
  });
  if (error) throw error;
}
