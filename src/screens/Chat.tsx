import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { Link, useLocation } from "react-router";
import {
  ArrowLeft,
  AtSign,
  Check,
  ImagePlus,
  LoaderCircle,
  MessageCircle,
  Mic,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Trash2,
  Link2,
  ExternalLink,
  Search,
  Send,
  Smile,
  Sticker,
  Users,
  X,
} from "lucide-react";
import { Eyebrow } from "../components/ui";
import { useAuth } from "../contexts/AuthContext";
import { useCrew } from "../hooks/useCrew";
import {
  getOrCreateDirectChat,
  getOrCreateTeamChat,
  insertChatMessage,
  listPinnedChatMessageIds,
  editChatMessage,
  hideChatMessageForMe,
  deleteChatMessageForEveryone,
  pinChatMessage,
  unpinChatMessage,
  listChatConversations,
  listChatMessages,
  listLatestChatMessages,
  signChatAttachment,
  uploadChatAttachment,
  type ChatConversation,
  type ChatMessage,
} from "../lib/supabase/chat";
import { supabase } from "../lib/supabase/client";
import { queueMeshChatMessage } from "../lib/mesh/chat-bridge";
import { MeshChatPanel } from "../components/MeshChatPanel";
import type { Member } from "../types";
import "../styles/chat.css";
import "../styles/mesh.css";

const EMOJIS = ["😀", "😂", "🥹", "😍", "🤝", "🙌", "👏", "👍", "👀", "🔥", "🚀", "💯", "❤️", "🧡", "💙", "🎉", "⚡", "🙏", "😎", "🤔", "💪", "✅", "📍", "✨"];
const STICKERS = ["🚀", "🔥", "🙌", "💪", "🎯", "🧡", "⚡", "🏆", "🤝", "💯", "🥳", "👑"];
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;

type LatestPreview = Pick<ChatMessage, "body" | "message_type" | "sender_id" | "created_at">;

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "JC";
}

function formatClock(value: string) {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

function formatConversationTime(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  return sameDay
    ? formatClock(value)
    : new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(date);
}

function previewText(preview?: LatestPreview & { deleted_for_everyone?: boolean }) {
  if (!preview) return "Start the conversation";
  if (preview.deleted_for_everyone) return "Message deleted";
  if (preview.message_type === "image") return "📷 Photo";
  if (preview.message_type === "audio") return "🎤 Voice note";
  if (preview.message_type === "sticker") return "✨ Sticker";
  return preview.body || "Message";
}

function renderMentionText(text: string, members: Member[]) {
  const names = members
    .map((member) => member.name.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!names.length) return text;
  const pattern = new RegExp(`(@(?:${names.join("|")}))`, "g");
  return text.split(pattern).map((part, index) =>
    part.startsWith("@")
      ? <strong className="chat-mention-tag" key={`${part}-${index}`}>{part}</strong>
      : part,
  );
}

function renderLinkedText(value: string, members: Member[]) {
  const parts = value.split(/(https?:\/\/[^\s<>]+)/gi);
  return parts.map((part, index) => {
    if (!/^https?:\/\//i.test(part)) return renderMentionText(part, members);
    let href = part;
    let trailing = "";
    while (/[.,!?;:]$/.test(href)) {
      trailing = href.slice(-1) + trailing;
      href = href.slice(0, -1);
    }
    try {
      const parsed = new URL(href);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return part;
      return <span key={`${index}-${href}`}><a className="chat-inline-link" href={parsed.href} target="_blank" rel="noopener noreferrer">{href}</a>{trailing}</span>;
    } catch {
      return part;
    }
  });
}

function linkPreview(value: string | null) {
  const match = value?.match(/https?:\/\/[^\s<>]+/i)?.[0];
  if (!match) return null;
  const href = match.replace(/[.,!?;:]+$/, "");
  try {
    const parsed = new URL(href);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return { href: parsed.href, domain: parsed.hostname.replace(/^www\./, "") };
  } catch {
    return null;
  }
}

function messageSummary(message: ChatMessage | null | undefined) {
  if (!message) return "Original message";
  if (message.deleted_for_everyone) return "This message was deleted.";
  if (message.message_type === "image") return "📷 Photo";
  if (message.message_type === "audio") return "🎤 Voice note";
  if (message.message_type === "sticker") return `✨ ${message.body || "Sticker"}`;
  return message.body || "Message";
}

function memberForConversation(conversation: ChatConversation, userId: string | undefined, members: Member[]) {
  if (conversation.kind === "group") return null;
  const otherId = conversation.member_a === userId ? conversation.member_b : conversation.member_a;
  return members.find((member) => member.profileId === otherId) ?? null;
}

export function Chat() {
  const location = useLocation();
  const { user, membership } = useAuth();
  const { crew: members } = useCrew();
  const groupId = membership?.group_id;
  const userId = user?.id;
  const requestedProfileId = (location.state as { openProfileId?: string } | null)?.openProfileId;

  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [previews, setPreviews] = useState<Record<string, LatestPreview>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [signedFiles, setSignedFiles] = useState<Record<string, string>>({});
  const [listLoading, setListLoading] = useState(true);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [search, setSearch] = useState("");
  const [body, setBody] = useState("");
  const [mentionIds, setMentionIds] = useState<string[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const [showStickers, setShowStickers] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [pinnedMessageIds, setPinnedMessageIds] = useState<string[]>([]);
  const [activeMessageMenu, setActiveMessageMenu] = useState<string | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingMessageBody, setEditingMessageBody] = useState("");
  const [messageActionBusy, setMessageActionBusy] = useState(false);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);

  const messageEndRef = useRef<HTMLDivElement>(null);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordingConversationRef = useRef<string | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const cancelRecordingRef = useRef(false);
  const selectedIdRef = useRef<string | null>(null);
  const messageRequestRef = useRef(0);
  const startHandledRef = useRef(false);
  selectedIdRef.current = selectedId;

  const refreshConversations = useCallback(async () => {
    if (!groupId) return [] as ChatConversation[];
    const rows = await listChatConversations(groupId);
    setConversations(rows);
    if (rows.length) {
      const latest = await listLatestChatMessages(rows.map((row) => row.id));
      const next: Record<string, LatestPreview> = {};
      for (const message of latest) {
        if (!next[message.conversation_id]) next[message.conversation_id] = message;
      }
      setPreviews(next);
    } else {
      setPreviews({});
    }
    return rows;
  }, [groupId]);

  const loadMessages = useCallback(async (conversationId: string) => {
    const requestId = ++messageRequestRef.current;
    setMessagesLoading(true);
    try {
      const [rows, pinnedIds] = await Promise.all([
        listChatMessages(conversationId, userId || ""),
        listPinnedChatMessageIds(conversationId),
      ]);
      if (requestId !== messageRequestRef.current || selectedIdRef.current !== conversationId) return;
      setMessages(rows);
      setPinnedMessageIds(pinnedIds);
      const attachmentRows = rows.filter((message) => message.attachment_path);
      const links = await Promise.all(attachmentRows.map(async (message) => {
        try {
          return [message.id, await signChatAttachment(message.attachment_path!)] as const;
        } catch {
          return [message.id, ""] as const;
        }
      }));
      if (requestId === messageRequestRef.current && selectedIdRef.current === conversationId) {
        setSignedFiles(Object.fromEntries(links));
      }
    } catch (reason) {
      if (requestId === messageRequestRef.current && selectedIdRef.current === conversationId) {
        setFeedback(reason instanceof Error ? reason.message : "Could not load this conversation.");
      }
    } finally {
      if (requestId === messageRequestRef.current) setMessagesLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!groupId || !userId || membership?.status !== "active") return;
    let active = true;
    setListLoading(true);

    void (async () => {
      try {
        const teamChatId = await getOrCreateTeamChat(groupId);
        let targetId = teamChatId;

        if (requestedProfileId && requestedProfileId !== userId && !startHandledRef.current) {
          startHandledRef.current = true;
          targetId = await getOrCreateDirectChat(groupId, requestedProfileId);
        }

        const rows = await refreshConversations();
        if (!active) return;
        setSelectedId(rows.some((row) => row.id === targetId) ? targetId : rows[0]?.id ?? null);
      } catch (reason) {
        if (active) setFeedback(reason instanceof Error ? reason.message : "Chat could not be started.");
      } finally {
        if (active) setListLoading(false);
      }
    })();

    return () => { active = false; };
  }, [groupId, userId, membership?.status, requestedProfileId, refreshConversations]);

  useEffect(() => {
    if (!groupId) return;
    const channel = supabase
      .channel(`jicops-chat-index-${groupId}`)
      .on("postgres_changes", {
        event: "INSERT",
        schema: "public",
        table: "chat_conversations",
        filter: `group_id=eq.${groupId}`,
      }, () => void refreshConversations())
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "chat_messages",
        filter: `group_id=eq.${groupId}`,
      }, () => void refreshConversations())
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [groupId, refreshConversations]);

  useEffect(() => {
    messageRequestRef.current += 1;
    setMessages([]);
    setSignedFiles({});
    setPinnedMessageIds([]);
    setActiveMessageMenu(null);
    setEditingMessageId(null);
    setReplyingTo(null);
    if (!selectedId) return;
    void loadMessages(selectedId);

    const channel = supabase
      .channel(`jicops-chat-${selectedId}`)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "chat_messages",
        filter: `conversation_id=eq.${selectedId}`,
      }, () => {
        void loadMessages(selectedId);
        void refreshConversations();
      })
      .subscribe();
    const pinChannel = supabase
      .channel(`jicops-chat-pins-${selectedId}`)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "chat_message_pins",
        filter: `conversation_id=eq.${selectedId}`,
      }, () => {
        void listPinnedChatMessageIds(selectedId).then(setPinnedMessageIds).catch(() => undefined);
      })
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
      void supabase.removeChannel(pinChannel);
    };
  }, [selectedId, userId, loadMessages, refreshConversations]);

  useEffect(() => {
    messageEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setRecordingSeconds((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(() => () => {
    if (recorderRef.current?.state === "recording") {
      recorderRef.current.onstop = null;
      recorderRef.current.stop();
    }
    recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  const selectedConversation = conversations.find((conversation) => conversation.id === selectedId) ?? null;
  const selectedOtherMember = selectedConversation
    ? memberForConversation(selectedConversation, userId, members)
    : null;
  const selectedTitle = selectedConversation?.kind === "group"
    ? selectedConversation.title || membership?.groups?.name || "JIC Crew"
    : selectedOtherMember?.name || "Private conversation";
  const selectedIsGroup = selectedConversation?.kind === "group";

  const filteredConversations = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return conversations.filter((conversation) => {
      const other = memberForConversation(conversation, userId, members);
      const title = conversation.kind === "group" ? conversation.title || "JIC Crew" : other?.name || "Crew member";
      return !needle || title.toLowerCase().includes(needle) || previewText(previews[conversation.id]).toLowerCase().includes(needle);
    });
  }, [conversations, members, previews, search, userId]);

  const filteredPeople = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return members.filter((member) => {
      if (!member.profileId || member.profileId === userId) return false;
      return !needle || member.name.toLowerCase().includes(needle) || String(member.id).includes(needle);
    }).slice(0, 30);
  }, [members, search, userId]);

  async function openDirectChat(member: Member) {
    if (!groupId || !member.profileId || !userId) return;
    setFeedback("");
    try {
      const id = await getOrCreateDirectChat(groupId, member.profileId);
      await refreshConversations();
      setSelectedId(id);
      setShowEmoji(false);
      setShowStickers(false);
    } catch (reason) {
      setFeedback(reason instanceof Error ? reason.message : "Could not open the private chat.");
    }
  }

  async function sendTextMessage() {
    if (!selectedConversation || !groupId || !userId || !body.trim() || sending) return;
    const text = body.trim();
    const selectedMentions = mentionIds.filter((id) => {
      const mentionedMember = members.find((member) => member.profileId === id);
      return Boolean(mentionedMember && text.includes(`@${mentionedMember.name}`));
    });
    setSending(true);
    setFeedback("");
    try {
      await insertChatMessage({
        conversationId: selectedConversation.id,
        groupId,
        senderId: userId,
        messageType: "text",
        body: text,
        mentions: selectedMentions,
        replyToId: replyingTo?.id ?? null,
      });
      setBody("");
      setReplyingTo(null);
      setMentionIds([]);
      setMentionQuery(null);
      void refreshConversations();
      if (selectedIdRef.current === selectedConversation.id) void loadMessages(selectedConversation.id);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Message could not be sent.";
      if (/failed to fetch|network|offline|timeout|connection|load failed|internet/i.test(message)) {
        try {
          const eventId = await queueMeshChatMessage({ groupId, profileId: userId, conversationId: selectedConversation.id, body: text, mentions: selectedMentions, replyToId: replyingTo?.id ?? null });
          setBody(""); setReplyingTo(null); setMentionIds([]); setMentionQuery(null);
          setFeedback("Encrypted message queued locally (" + eventId.slice(0, 8) + "). Recipient delivery is not yet confirmed.");
          return;
        } catch (meshReason) {
          setFeedback(message + " Mesh fallback unavailable: " + (meshReason instanceof Error ? meshReason.message : "mesh is not enabled"));
          return;
        }
      }
      setFeedback(message);
    } finally {
      setSending(false);
      composerRef.current?.focus();
    }
  }

  async function sendSticker(sticker: string) {
    if (!selectedConversation || !groupId || !userId || sending) return;
    setSending(true);
    setFeedback("");
    try {
      await insertChatMessage({
        conversationId: selectedConversation.id,
        groupId,
        senderId: userId,
        messageType: "sticker",
        body: sticker,
        replyToId: replyingTo?.id ?? null,
      });
      setReplyingTo(null);
      setShowStickers(false);
      void refreshConversations();
      if (selectedIdRef.current === selectedConversation.id) void loadMessages(selectedConversation.id);
    } catch (reason) {
      setFeedback(reason instanceof Error ? reason.message : "Sticker could not be sent.");
    } finally {
      setSending(false);
    }
  }

  async function saveMessageEdit(messageId: string) {
    const nextBody = editingMessageBody.trim();
    if (!nextBody || messageActionBusy) return;
    setMessageActionBusy(true);
    setFeedback("");
    try {
      await editChatMessage(messageId, nextBody);
      setEditingMessageId(null);
      setEditingMessageBody("");
      setActiveMessageMenu(null);
      if (selectedIdRef.current) await loadMessages(selectedIdRef.current);
      void refreshConversations();
    } catch (reason) {
      setFeedback(reason instanceof Error ? reason.message : "Message could not be edited.");
    } finally {
      setMessageActionBusy(false);
    }
  }

  async function deleteMessageForMe(messageId: string) {
    if (messageActionBusy) return;
    setMessageActionBusy(true);
    setFeedback("");
    try {
      await hideChatMessageForMe(messageId);
      setMessages((current) => current.filter((message) => message.id !== messageId));
      setPinnedMessageIds((current) => current.filter((id) => id !== messageId));
      setActiveMessageMenu(null);
    } catch (reason) {
      setFeedback(reason instanceof Error ? reason.message : "Message could not be removed from your chat.");
    } finally {
      setMessageActionBusy(false);
    }
  }

  async function deleteMessageForAll(message: ChatMessage) {
    if (messageActionBusy) return;
    const confirmed = window.confirm("Delete this message for everyone in this conversation?");
    if (!confirmed) return;
    setMessageActionBusy(true);
    setFeedback("");
    try {
      const attachmentPath = await deleteChatMessageForEveryone(message.id);
      if (attachmentPath) {
        const { error } = await supabase.storage.from("chat-media").remove([attachmentPath]);
        if (error) console.warn("Chat attachment cleanup failed:", error.message);
      }
      setActiveMessageMenu(null);
      if (selectedIdRef.current) await loadMessages(selectedIdRef.current);
      void refreshConversations();
    } catch (reason) {
      setFeedback(reason instanceof Error ? reason.message : "Message could not be deleted for everyone.");
    } finally {
      setMessageActionBusy(false);
    }
  }

  async function toggleMessagePin(messageId: string) {
    if (messageActionBusy) return;
    setMessageActionBusy(true);
    setFeedback("");
    try {
      if (pinnedMessageIds.includes(messageId)) {
        await unpinChatMessage(messageId);
        setPinnedMessageIds((current) => current.filter((id) => id !== messageId));
      } else {
        await pinChatMessage(messageId);
        setPinnedMessageIds((current) => [messageId, ...current.filter((id) => id !== messageId)]);
      }
      setActiveMessageMenu(null);
    } catch (reason) {
      setFeedback(reason instanceof Error ? reason.message : "Pin status could not be updated.");
    } finally {
      setMessageActionBusy(false);
    }
  }

  async function sendAttachment(
    file: File,
    kind: "image" | "audio",
    caption = "",
    conversationIdOverride?: string,
  ) {
    const conversationId = conversationIdOverride || selectedConversation?.id;
    if (!conversationId || !groupId || !userId || sending) return;
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setFeedback("Files must be 15 MB or smaller.");
      return;
    }
    setSending(true);
    setFeedback("");
    let uploadedPath: string | null = null;
    try {
      uploadedPath = await uploadChatAttachment(groupId, conversationId, userId, file);
      await insertChatMessage({
        conversationId,
        groupId,
        senderId: userId,
        messageType: kind,
        body: caption.trim() || (kind === "audio" ? "Voice note" : null),
        attachmentPath: uploadedPath,
        attachmentMime: file.type.split(";")[0] || (kind === "audio" ? "audio/webm" : "image/jpeg"),
        attachmentSize: file.size,
        replyToId: replyingTo?.id ?? null,
      });
      setReplyingTo(null);
      setBody("");
      setMentionIds([]);
      setMentionQuery(null);
      void refreshConversations();
      if (selectedIdRef.current === conversationId) void loadMessages(conversationId);
    } catch (reason) {
      if (uploadedPath) {
        await supabase.storage.from("chat-media").remove([uploadedPath]).catch(() => undefined);
      }
      setFeedback(reason instanceof Error ? reason.message : "Attachment could not be sent.");
    } finally {
      setSending(false);
    }
  }

  function handleImageSelection(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setFeedback("Choose an image or photo file.");
      return;
    }
    void sendAttachment(file, "image", body);
  }

  async function startVoiceRecording() {
    if (!selectedConversation || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setFeedback("Voice recording is not supported in this browser or device.");
      return;
    }
    try {
      setFeedback("");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordingStreamRef.current = stream;
      recordingConversationRef.current = selectedConversation.id;
      recordingChunksRef.current = [];
      cancelRecordingRef.current = false;
      const candidates = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];
      const mimeType = candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate));
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) recordingChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const type = recorder.mimeType || "audio/webm";
        const blob = new Blob(recordingChunksRef.current, { type });
        const extension = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        const file = new File([blob], `jicops-voice-${Date.now()}.${extension}`, { type });
        stream.getTracks().forEach((track) => track.stop());
        recordingStreamRef.current = null;
        setRecording(false);
        setRecordingSeconds(0);
        const targetConversationId = recordingConversationRef.current;
        recordingConversationRef.current = null;
        if (!cancelRecordingRef.current && blob.size > 0) {
          void sendAttachment(file, "audio", "", targetConversationId || undefined);
        }
        cancelRecordingRef.current = false;
      };
      recorder.start();
      setRecordingSeconds(0);
      setRecording(true);
    } catch (reason) {
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
      recordingStreamRef.current = null;
      recordingConversationRef.current = null;
      setRecording(false);
      setFeedback(reason instanceof Error ? reason.message : "Microphone permission was denied.");
    }
  }

  function stopVoiceRecording() {
    cancelRecordingRef.current = false;
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }

  function cancelVoiceRecording() {
    cancelRecordingRef.current = true;
    if (recorderRef.current?.state === "recording") {
      recorderRef.current.stop();
    } else {
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
      recordingStreamRef.current = null;
      recordingConversationRef.current = null;
      setRecording(false);
    }
  }

  function handleComposerChange(value: string) {
    setBody(value);
    const at = value.lastIndexOf("@");
    const before = at > 0 ? value[at - 1] : " ";
    const token = at >= 0 ? value.slice(at + 1) : "";
    if (selectedIsGroup && at >= 0 && (at === 0 || /\s/.test(before)) && !/\s/.test(token)) {
      setMentionQuery(token.toLowerCase());
    } else {
      setMentionQuery(null);
    }

  }

  function insertMention(member: Member) {
    if (!member.profileId) return;
    const at = body.lastIndexOf("@");
    const nextBody = at >= 0 ? `${body.slice(0, at)}@${member.name} ` : `${body}@${member.name} `;
    setBody(nextBody);
    setMentionIds((current) => [...new Set([...current, member.profileId!])]);
    setMentionQuery(null);
    composerRef.current?.focus();
  }

  function addEmoji(emoji: string) {
    setBody((current) => `${current}${emoji}`);
    setShowEmoji(false);
    composerRef.current?.focus();
  }

  const mentionMatches = mentionQuery === null || !selectedIsGroup
    ? []
    : members.filter((member) => member.profileId && member.profileId !== userId && member.name.toLowerCase().includes(mentionQuery)).slice(0, 6);
  const pinnedMessage = [...messages].reverse().find((message) =>
    pinnedMessageIds.includes(message.id) && !message.deleted_for_everyone
  ) || null;

  return (
    <div className={`page chat-page ${selectedId ? "has-active-chat" : ""}`}>
      <header className="chat-page-heading">
        <div>
          <Eyebrow>JICOPS communications · authorised crew only</Eyebrow>
          <h1>crew <em>chat.</em></h1>
          <p>Coordinate with your team, share updates and keep conversations in one place.</p>
        </div>
        <div className="chat-secure-pill"><span /> MEMBERS-ONLY CHAT</div>
      </header>

      <div className="chat-layout">
        <aside className="chat-sidebar">
          <div className="chat-sidebar-top">
            <div><span className="chat-sidebar-kicker">MESSAGES</span><b>Conversations</b></div>
            <span className="chat-total-count">{conversations.length}</span>
          </div>
          <label className="chat-search">
            <Search size={16} />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search chats or crew" />
          </label>

          <div className="chat-list-scroll">
            <div className="chat-list-label">YOUR CHATS</div>
            {listLoading && <div className="chat-list-loading"><LoaderCircle className="spin" size={17} /> Loading chats…</div>}
            {!listLoading && filteredConversations.length === 0 && <div className="chat-empty-list">No conversations yet. Start with the crew chat or choose a member below.</div>}
            {filteredConversations.map((conversation) => {
              const other = memberForConversation(conversation, userId, members);
              const title = conversation.kind === "group"
                ? conversation.title || membership?.groups?.name || "JIC Crew"
                : other?.name || "Crew member";
              const subtitle = previewText(previews[conversation.id]);
              const isActive = selectedId === conversation.id;
              return (
                <button type="button" className={`chat-conversation-row ${isActive ? "active" : ""}`} key={conversation.id} onClick={() => setSelectedId(conversation.id)} disabled={recording}>
                  <span className={`chat-list-avatar ${conversation.kind === "group" ? "team" : ""}`}>
                    {conversation.kind === "group" ? <Users size={19} /> : other?.photo ? <img src={other.photo} alt="" /> : initials(title)}
                    {conversation.kind === "direct" && other?.sharing === "live" && <i />}
                  </span>
                  <span className="chat-conversation-copy">
                    <span className="chat-conversation-name">{title}</span>
                    <span className="chat-conversation-preview">{subtitle}</span>
                  </span>
                  <span className="chat-conversation-time">{formatConversationTime(previews[conversation.id]?.created_at || conversation.updated_at)}</span>
                </button>
              );
            })}

            <div className="chat-list-label people-label">START A PRIVATE CHAT</div>
            {filteredPeople.map((member) => (
              <button type="button" className="chat-person-row" key={member.profileId} onClick={() => void openDirectChat(member)} disabled={recording}>
                <span className="chat-list-avatar">{member.photo ? <img src={member.photo} alt="" /> : initials(member.name)}</span>
                <span className="chat-conversation-copy"><span className="chat-conversation-name">{member.name}</span><span className="chat-conversation-preview">{member.role || "JIC crew member"}</span></span>
                <MessageCircle size={15} />
              </button>
            ))}
          </div>
          <div className="chat-sidebar-footer"><span className="chat-lock-dot" /> Messages are visible only to authorised chat participants.</div>
        </aside>

        <section className="chat-window">
          {selectedConversation ? (
            <>
              <header className="chat-window-header">
                <button className="chat-mobile-back" type="button" onClick={() => setSelectedId(null)} aria-label="Back to conversations" disabled={recording}><ArrowLeft size={19} /></button>
                <span className={`chat-window-avatar ${selectedIsGroup ? "team" : ""}`}>
                  {selectedIsGroup ? <Users size={19} /> : selectedOtherMember?.photo ? <img src={selectedOtherMember.photo} alt="" /> : initials(selectedTitle)}
                </span>
                <div className="chat-window-title">{selectedOtherMember?.profileId ? <Link className="chat-window-name-link" to={`/app/crew/${encodeURIComponent(selectedOtherMember.profileId)}`}>{selectedTitle}</Link> : <b>{selectedTitle}</b>}<span>{selectedIsGroup ? `${members.length} authorised crew members` : selectedOtherMember?.role || "Private chat"}</span></div>
                <div className="chat-window-actions"><span className="chat-live-status"><i /> REAL-TIME</span></div>
              </header>

              {groupId && userId && <MeshChatPanel groupId={groupId} profileId={userId} conversationId={selectedConversation.id} />}

              {pinnedMessage && (
                <button
                  type="button"
                  className="chat-pinned-banner"
                  onClick={() => document.getElementById(`chat-message-${pinnedMessage.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" })}
                  title="Jump to pinned message"
                >
                  <Pin size={14} />
                  <span><b>Pinned message</b><small>{pinnedMessage.body || (pinnedMessage.message_type === "image" ? "Photo" : pinnedMessage.message_type === "audio" ? "Voice note" : "Sticker")}</small></span>
                  <ExternalLink size={13} />
                </button>
              )}

              <div className="chat-messages" aria-live="polite">
                <div className="chat-date-divider"><span>JICOPS · CREW CHAT</span></div>
                {messagesLoading && <div className="chat-message-loading"><LoaderCircle className="spin" size={18} /> Loading messages…</div>}
                {!messagesLoading && messages.length === 0 && (
                  <div className="chat-welcome-empty"><span>{selectedIsGroup ? <Users size={25} /> : <MessageCircle size={25} />}</span><b>{selectedIsGroup ? "Your team space is ready." : `Start a conversation with ${selectedTitle}.`}</b><p>Share a quick update, send a photo or record a voice note.</p></div>
                )}
                {messages.map((message) => {
                  const mine = message.sender_id === userId;
                  const sender = members.find((member) => member.profileId === message.sender_id);
                  const preview = linkPreview(message.body);
                  const repliedTo = message.reply_to_id ? messages.find((item) => item.id === message.reply_to_id) : null;
                  return (
                    <article
                      id={`chat-message-${message.id}`}
                      className={`chat-message ${mine ? "mine" : "theirs"} ${message.message_type === "sticker" ? "sticker-message" : ""} ${message.deleted_for_everyone ? "deleted-message" : ""}`}
                      key={message.id}
                      onTouchStart={(event) => {
                        const touch = event.touches[0];
                        if (!touch) return;
                        swipeStartRef.current = { x: touch.clientX, y: touch.clientY };
                      }}
                      onTouchEnd={(event) => {
                        const start = swipeStartRef.current;
                        swipeStartRef.current = null;
                        const touch = event.changedTouches[0];
                        if (!start || !touch || message.deleted_for_everyone) return;
                        const deltaX = touch.clientX - start.x;
                        const deltaY = touch.clientY - start.y;
                        if (deltaX > 64 && Math.abs(deltaY) < 48) {
                          setReplyingTo(message);
                          setActiveMessageMenu(null);
                          setShowEmoji(false);
                          setShowStickers(false);
                          composerRef.current?.focus();
                        }
                      }}
                    >
                      {selectedIsGroup && <Link className="chat-message-sender" to={mine ? "/app/identity" : sender?.profileId ? `/app/crew/${encodeURIComponent(sender.profileId)}` : "/app/crew"}>{sender?.name || (mine ? "You" : "Crew member")}</Link>}
                      <div className="chat-bubble">
                        {message.reply_to_id && (
                          <button
                            type="button"
                            className="chat-reply-reference"
                            onClick={() => repliedTo && document.getElementById(`chat-message-${repliedTo.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" })}
                            disabled={!repliedTo}
                            title="Jump to replied message"
                          >
                            <span />
                            <strong>{repliedTo?.sender_id === userId ? "You" : members.find((member) => member.profileId === repliedTo?.sender_id)?.name || "Reply"}</strong>
                            <small>{messageSummary(repliedTo)}</small>
                          </button>
                        )}
                        {!message.deleted_for_everyone && (
                          <div className="chat-message-toolbar">
                            <button
                              type="button"
                              className="chat-message-menu-trigger"
                              onClick={() => setActiveMessageMenu((current) => current === message.id ? null : message.id)}
                              aria-label="Message actions"
                              aria-expanded={activeMessageMenu === message.id}
                            ><MoreHorizontal size={16} /></button>
                            {activeMessageMenu === message.id && (
                              <div className="chat-message-menu" role="menu">
                                {mine && message.message_type === "text" && (
                                  <button type="button" role="menuitem" onClick={() => { setEditingMessageId(message.id); setEditingMessageBody(message.body || ""); setActiveMessageMenu(null); }}><Pencil size={14} /> Edit message</button>
                                )}
                                <button type="button" role="menuitem" onClick={() => void toggleMessagePin(message.id)}>
                                  {pinnedMessageIds.includes(message.id) ? <PinOff size={14} /> : <Pin size={14} />}
                                  {pinnedMessageIds.includes(message.id) ? "Unpin message" : "Pin message"}
                                </button>
                                <button type="button" role="menuitem" onClick={() => void deleteMessageForMe(message.id)} disabled={messageActionBusy}><Trash2 size={14} /> Delete for me</button>
                                {mine && <button type="button" role="menuitem" className="danger" onClick={() => void deleteMessageForAll(message)} disabled={messageActionBusy}><Trash2 size={14} /> Delete for everyone</button>}
                              </div>
                            )}
                          </div>
                        )}
                        {message.deleted_for_everyone ? (
                          <p className="chat-deleted-copy">This message was deleted.</p>
                        ) : message.message_type === "sticker" ? (
                          <div className="chat-sticker-display" aria-label="Sticker">{message.body}</div>
                        ) : message.message_type === "image" ? (
                          <>
                            {signedFiles[message.id] ? <a className="chat-image-link" href={signedFiles[message.id]} target="_blank" rel="noreferrer"><img className="chat-image-attachment" src={signedFiles[message.id]} alt={message.body || "Shared image"} loading="lazy" /></a> : <span className="chat-attachment-placeholder">Loading photo…</span>}
                            {message.body && <p>{renderLinkedText(message.body, members)}</p>}
                          </>
                        ) : message.message_type === "audio" ? (
                          <div className="chat-audio-message"><span className="chat-audio-icon"><Mic size={16} /></span><div><b>Voice note</b>{signedFiles[message.id] ? <audio controls preload="metadata" src={signedFiles[message.id]} /> : <small>Preparing audio…</small>}</div></div>
                        ) : editingMessageId === message.id ? (
                          <div className="chat-edit-composer">
                            <textarea value={editingMessageBody} maxLength={10000} onChange={(event) => setEditingMessageBody(event.target.value)} aria-label="Edit message" />
                            <div><button type="button" onClick={() => { setEditingMessageId(null); setEditingMessageBody(""); }} disabled={messageActionBusy}>Cancel</button><button type="button" className="save" onClick={() => void saveMessageEdit(message.id)} disabled={messageActionBusy || !editingMessageBody.trim()}>{messageActionBusy ? "Saving…" : "Save edit"}</button></div>
                          </div>
                        ) : (
                          <>
                            <p>{renderLinkedText(message.body || "", members)}</p>
                            {preview && (
                              <a className="chat-link-preview" href={preview.href} target="_blank" rel="noopener noreferrer">
                                <span><Link2 size={15} /></span>
                                <span><b>{preview.domain}</b><small>{preview.href}</small></span>
                                <ExternalLink size={13} />
                              </a>
                            )}
                          </>
                        )}
                        {pinnedMessageIds.includes(message.id) && !message.deleted_for_everyone && <span className="chat-pinned-chip"><Pin size={10} /> PINNED</span>}
                        <div className="chat-bubble-meta"><time>{formatClock(message.created_at)}</time>{message.edited_at && !message.deleted_for_everyone && <span>Edited</span>}{mine && <Check size={12} />}</div>
                      </div>
                    </article>
                  );
                })}
                <div ref={messageEndRef} />
              </div>

              {feedback && <div className="chat-feedback" role="status">{feedback}<button type="button" onClick={() => setFeedback("")} aria-label="Dismiss"><X size={13} /></button></div>}

              <div className="chat-composer-wrap">
                {replyingTo && (
                  <div className="chat-replying-bar">
                    <span className="chat-replying-accent" />
                    <div>
                      <small>REPLYING TO {replyingTo.sender_id === userId ? "YOUR MESSAGE" : (members.find((member) => member.profileId === replyingTo.sender_id)?.name || "CREW MEMBER").toUpperCase()}</small>
                      <b>{messageSummary(replyingTo)}</b>
                    </div>
                    <button type="button" onClick={() => setReplyingTo(null)} aria-label="Cancel reply"><X size={16} /></button>
                  </div>
                )}
                {mentionQuery !== null && mentionMatches.length > 0 && (
                  <div className="chat-popover chat-mention-popover">
                    <span className="chat-popover-heading">MENTION A CREW MEMBER</span>
                    {mentionMatches.map((member) => <button type="button" key={member.profileId} onClick={() => insertMention(member)}><span className="chat-mini-avatar">{initials(member.name)}</span><b>{member.name}</b><small>{member.role}</small></button>)}
                  </div>
                )}
                {showEmoji && <div className="chat-popover chat-emoji-popover"><span className="chat-popover-heading">EMOJIS</span><div>{EMOJIS.map((emoji) => <button type="button" key={emoji} onClick={() => addEmoji(emoji)}>{emoji}</button>)}</div></div>}
                {showStickers && <div className="chat-popover chat-sticker-popover"><span className="chat-popover-heading">JICOPS STICKERS</span><div>{STICKERS.map((sticker, index) => <button type="button" key={`${sticker}-${index}`} onClick={() => void sendSticker(sticker)}><span>{sticker}</span><small>{["Launch", "Fire", "Well done", "Power", "On target", "JIC spirit", "Energy", "Winner", "Together", "Perfect", "Celebrate", "Legend"][index]}</small></button>)}</div></div>}

                {recording ? (
                  <div className="chat-recording-bar"><span className="chat-recording-pulse" /><b>Recording voice note</b><time>{String(Math.floor(recordingSeconds / 60)).padStart(2, "0")}:{String(recordingSeconds % 60).padStart(2, "0")}</time><button type="button" onClick={stopVoiceRecording}><span>Stop & send</span><Send size={15} /></button><button type="button" className="chat-cancel-recording" onClick={cancelVoiceRecording} aria-label="Cancel recording"><X size={17} /></button></div>
                ) : (
                  <div className="chat-composer">
                    <input ref={imageInputRef} type="file" accept="image/*" capture="environment" hidden onChange={handleImageSelection} />
                    <button type="button" className="chat-tool-button" title="Attach a photo" aria-label="Attach a photo" onClick={() => imageInputRef.current?.click()} disabled={sending}><ImagePlus size={19} /></button>
                    <button type="button" className={`chat-tool-button ${showStickers ? "active" : ""}`} title="Stickers" aria-label="Stickers" onClick={() => { setShowStickers((value) => !value); setShowEmoji(false); }}><Sticker size={19} /></button>
                    <button type="button" className={`chat-tool-button ${showEmoji ? "active" : ""}`} title="Emoji" aria-label="Emoji" onClick={() => { setShowEmoji((value) => !value); setShowStickers(false); }}><Smile size={19} /></button>
                    {selectedIsGroup && <button type="button" className="chat-tool-button chat-mention-button" title="Mention someone" aria-label="Mention someone" onClick={() => { setBody((value) => value.endsWith(" ") || !value ? `${value}@` : `${value} @`); setMentionQuery(""); composerRef.current?.focus(); }}><AtSign size={18} /></button>}
                    <textarea
                      ref={composerRef}
                      rows={1}
                      maxLength={10000}
                      value={body}
                      onChange={(event) => handleComposerChange(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey) {
                          event.preventDefault();
                          void sendTextMessage();
                        }
                      }}
                      placeholder="Write a message…"
                      aria-label="Write a message"
                    />
                    {body.trim() ? (
                      <button type="button" className="chat-send-button" onClick={() => void sendTextMessage()} disabled={sending} aria-label="Send message">{sending ? <LoaderCircle className="spin" size={17} /> : <Send size={17} />}</button>
                    ) : (
                      <button type="button" className="chat-mic-button" onClick={() => void startVoiceRecording()} disabled={sending} title="Record voice note" aria-label="Record voice note"><Mic size={19} /></button>
                    )}
                  </div>
                )}
                <div className="chat-composer-footnote"><span>Enter to send · Shift + Enter for a new line</span><span>Photos up to 15 MB</span></div>
              </div>
            </>
          ) : (
            <div className="chat-no-selection"><span><MessageCircle size={34} /></span><h2>your crew,<br /><em>in sync.</em></h2><p>Choose a conversation or start a private chat with any authorised crew member.</p></div>
          )}
        </section>
      </div>

    </div>
  );
}
