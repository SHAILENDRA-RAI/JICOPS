-- JICOPS Chat: one group conversation per group + private member conversations.
-- Run this migration in Supabase SQL Editor before deploying the chat UI.

create table if not exists public.chat_conversations (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  kind text not null check (kind in ('group', 'direct')),
  title text,
  created_by uuid references public.profiles(id) on delete set null,
  member_a uuid references public.profiles(id) on delete cascade,
  member_b uuid references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chat_conversation_members_check check (
    (kind = 'group' and member_a is null and member_b is null)
    or
    (kind = 'direct' and member_a is not null and member_b is not null and member_a <> member_b)
  )
);

create unique index if not exists chat_one_group_conversation_per_group
  on public.chat_conversations(group_id) where kind = 'group';
create unique index if not exists chat_one_direct_conversation_per_pair
  on public.chat_conversations(group_id, member_a, member_b) where kind = 'direct';
create index if not exists chat_conversations_group_updated_idx
  on public.chat_conversations(group_id, updated_at desc);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
  group_id uuid not null references public.groups(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  message_type text not null default 'text' check (message_type in ('text', 'image', 'audio', 'sticker')),
  body text,
  attachment_path text,
  attachment_mime text,
  attachment_size bigint,
  mentions uuid[] not null default '{}'::uuid[],
  reply_to_id uuid references public.chat_messages(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint chat_message_content_check check (
    (message_type in ('text', 'sticker') and body is not null and length(btrim(body)) > 0)
    or
    (message_type in ('image', 'audio') and (attachment_path is not null or (body is not null and length(btrim(body)) > 0)))
  ),
  constraint chat_attachment_size_check check (attachment_size is null or attachment_size between 0 and 15728640),
  constraint chat_message_body_length_check check (body is null or length(body) <= 10000),
  constraint chat_message_mentions_limit check (cardinality(mentions) <= 50)
);

create index if not exists chat_messages_conversation_time_idx
  on public.chat_messages(conversation_id, created_at desc);
create index if not exists chat_messages_group_time_idx
  on public.chat_messages(group_id, created_at desc);

alter table public.chat_conversations enable row level security;
alter table public.chat_messages enable row level security;

revoke all on table public.chat_messages from public, anon, authenticated;
grant select, insert on table public.chat_messages to authenticated;

drop policy if exists "JICOPS chat conversations visible to participants" on public.chat_conversations;
create policy "JICOPS chat conversations visible to participants"
on public.chat_conversations
for select
to authenticated
using (
  public.is_group_member(group_id)
  and (kind = 'group' or auth.uid() = member_a or auth.uid() = member_b)
);

-- Conversation creation is deliberately routed through the two checked RPCs below.
revoke all on table public.chat_conversations from public, anon, authenticated;
grant select on table public.chat_conversations to authenticated;

drop policy if exists "JICOPS chat messages visible to participants" on public.chat_messages;
create policy "JICOPS chat messages visible to participants"
on public.chat_messages
for select
to authenticated
using (
  exists (
    select 1
    from public.chat_conversations c
    where c.id = chat_messages.conversation_id
      and c.group_id = chat_messages.group_id
      and public.is_group_member(c.group_id)
      and (c.kind = 'group' or auth.uid() = c.member_a or auth.uid() = c.member_b)
  )
);

drop policy if exists "JICOPS members send chat messages" on public.chat_messages;
create policy "JICOPS members send chat messages"
on public.chat_messages
for insert
to authenticated
with check (
  sender_id = auth.uid()
  and exists (
    select 1
    from public.chat_conversations c
    where c.id = chat_messages.conversation_id
      and c.group_id = chat_messages.group_id
      and public.is_group_member(c.group_id)
      and (c.kind = 'group' or auth.uid() = c.member_a or auth.uid() = c.member_b)
      and not exists (
        select 1
        from unnest(chat_messages.mentions) as mentioned(profile_id)
        where not exists (
          select 1 from public.group_members gm
          where gm.group_id = c.group_id
            and gm.profile_id = mentioned.profile_id
            and gm.status = 'active'
        )
      )
      and (c.kind = 'group' or chat_messages.mentions <@ array[c.member_a, c.member_b])
  )
);

create or replace function public.jicops_get_or_create_team_chat(p_group_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  conversation_id uuid;
begin
  if auth.uid() is null or not public.is_group_member(p_group_id) then
    raise exception 'Not authorised for this group chat';
  end if;

  insert into public.chat_conversations(group_id, kind, title, created_by)
  values (p_group_id, 'group', 'JIC Crew', auth.uid())
  on conflict (group_id) where kind = 'group' do nothing;

  select c.id into conversation_id
  from public.chat_conversations c
  where c.group_id = p_group_id and c.kind = 'group'
  limit 1;

  if conversation_id is null then
    raise exception 'Unable to create the team chat';
  end if;
  return conversation_id;
end;
$$;

create or replace function public.jicops_get_or_create_direct_chat(
  p_group_id uuid,
  p_other_profile_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  first_member uuid;
  second_member uuid;
  conversation_id uuid;
begin
  if auth.uid() is null or p_other_profile_id is null or p_other_profile_id = auth.uid() then
    raise exception 'Choose another crew member';
  end if;

  if not public.is_group_member(p_group_id)
    or not exists (
      select 1 from public.group_members gm
      where gm.group_id = p_group_id
        and gm.profile_id = p_other_profile_id
        and gm.status = 'active'
    ) then
    raise exception 'Private chat is available only between active members of the same group';
  end if;

  if auth.uid() < p_other_profile_id then
    first_member := auth.uid();
    second_member := p_other_profile_id;
  else
    first_member := p_other_profile_id;
    second_member := auth.uid();
  end if;

  insert into public.chat_conversations(group_id, kind, title, created_by, member_a, member_b)
  values (p_group_id, 'direct', null, auth.uid(), first_member, second_member)
  on conflict (group_id, member_a, member_b) where kind = 'direct' do nothing;

  select c.id into conversation_id
  from public.chat_conversations c
  where c.group_id = p_group_id
    and c.kind = 'direct'
    and c.member_a = first_member
    and c.member_b = second_member
  limit 1;

  if conversation_id is null then
    raise exception 'Unable to create the private chat';
  end if;
  return conversation_id;
end;
$$;

revoke all on function public.jicops_get_or_create_team_chat(uuid) from public, anon;
revoke all on function public.jicops_get_or_create_direct_chat(uuid, uuid) from public, anon;
grant execute on function public.jicops_get_or_create_team_chat(uuid) to authenticated;
grant execute on function public.jicops_get_or_create_direct_chat(uuid, uuid) to authenticated;

create or replace function public.jicops_touch_chat_conversation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.chat_conversations
  set updated_at = greatest(now(), new.created_at)
  where id = new.conversation_id;
  return new;
end;
$$;

drop trigger if exists jicops_chat_message_touch_conversation on public.chat_messages;
create trigger jicops_chat_message_touch_conversation
after insert on public.chat_messages
for each row execute function public.jicops_touch_chat_conversation();

create or replace function public.jicops_notify_chat_mentions()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if cardinality(new.mentions) > 0 then
    insert into public.notifications(group_id, recipient_id, type, title, message, related_record_id)
    select
      new.group_id,
      mentioned.profile_id,
      'chat_mention',
      'You were mentioned in JICOPS Chat',
      left(coalesce(new.body, 'You were mentioned in a chat message.'), 220),
      new.id
    from unnest(new.mentions) as mentioned(profile_id)
    join public.group_members gm
      on gm.group_id = new.group_id
     and gm.profile_id = mentioned.profile_id
     and gm.status = 'active'
    where mentioned.profile_id <> new.sender_id;
  end if;
  return new;
end;
$$;

drop trigger if exists jicops_chat_mention_notifications on public.chat_messages;
create trigger jicops_chat_mention_notifications
after insert on public.chat_messages
for each row execute function public.jicops_notify_chat_mentions();

-- Private attachment storage. Object path: group_id/conversation_id/uploader_id/file.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-media',
  'chat-media',
  false,
  15728640,
  array[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic',
    'audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg', 'audio/wav', 'audio/aac'
  ]::text[]
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "JICOPS chat media read by conversation participants" on storage.objects;
create policy "JICOPS chat media read by conversation participants"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'chat-media'
  and exists (
    select 1
    from public.chat_conversations c
    where c.id = case
        when (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then (storage.foldername(name))[2]::uuid
        else null
      end
      and c.group_id = case
        when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then (storage.foldername(name))[1]::uuid
        else null
      end
      and public.is_group_member(c.group_id)
      and (c.kind = 'group' or auth.uid() = c.member_a or auth.uid() = c.member_b)
  )
);

drop policy if exists "JICOPS members upload chat media to own folder" on storage.objects;
create policy "JICOPS members upload chat media to own folder"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'chat-media'
  and (storage.foldername(name))[3] = auth.uid()::text
  and exists (
    select 1
    from public.chat_conversations c
    where c.id = case
        when (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then (storage.foldername(name))[2]::uuid
        else null
      end
      and c.group_id = case
        when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then (storage.foldername(name))[1]::uuid
        else null
      end
      and public.is_group_member(c.group_id)
      and (c.kind = 'group' or auth.uid() = c.member_a or auth.uid() = c.member_b)
  )
);

drop policy if exists "JICOPS members remove own chat uploads" on storage.objects;
create policy "JICOPS members remove own chat uploads"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'chat-media'
  and (storage.foldername(name))[3] = auth.uid()::text
);

-- Realtime message inserts keep open chat windows in sync.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'chat_messages'
  ) then
    alter publication supabase_realtime add table public.chat_messages;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'chat_conversations'
  ) then
    alter publication supabase_realtime add table public.chat_conversations;
  end if;
end;
$$;
