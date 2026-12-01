-- JICOPS Chat actions: edit, per-user delete, delete for everyone and pins.
-- Apply this migration once in Supabase SQL Editor after 202611300002_chat.sql.

alter table public.chat_messages
  add column if not exists edited_at timestamptz,
  add column if not exists deleted_for_everyone boolean not null default false,
  add column if not exists deleted_at timestamptz;

do $$
begin
  alter table public.chat_messages drop constraint if exists chat_message_content_check;
  alter table public.chat_messages
    add constraint chat_message_content_check check (
      deleted_for_everyone
      or (message_type in ('text', 'sticker') and body is not null and length(btrim(body)) > 0)
      or (message_type in ('image', 'audio') and (attachment_path is not null or (body is not null and length(btrim(body)) > 0)))
    );
end;
$$;

create table if not exists public.chat_message_user_deletions (
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  deleted_at timestamptz not null default now(),
  primary key (message_id, profile_id)
);

create table if not exists public.chat_message_pins (
  conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
  group_id uuid not null references public.groups(id) on delete cascade,
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  pinned_by uuid not null references public.profiles(id) on delete cascade,
  pinned_at timestamptz not null default now(),
  primary key (conversation_id, message_id)
);

create index if not exists chat_message_pins_conversation_time_idx
  on public.chat_message_pins(conversation_id, pinned_at desc);

alter table public.chat_message_user_deletions enable row level security;
alter table public.chat_message_pins enable row level security;

revoke all on table public.chat_message_user_deletions from public, anon, authenticated;
grant select on table public.chat_message_user_deletions to authenticated;
revoke all on table public.chat_message_pins from public, anon, authenticated;
grant select on table public.chat_message_pins to authenticated;

drop policy if exists "JICOPS users view their own hidden chat messages" on public.chat_message_user_deletions;
create policy "JICOPS users view their own hidden chat messages"
on public.chat_message_user_deletions for select to authenticated
using (profile_id = auth.uid());

drop policy if exists "JICOPS participants view pinned messages" on public.chat_message_pins;
create policy "JICOPS participants view pinned messages"
on public.chat_message_pins for select to authenticated
using (
  exists (
    select 1 from public.chat_conversations c
    where c.id = chat_message_pins.conversation_id
      and c.group_id = chat_message_pins.group_id
      and public.is_group_member(c.group_id)
      and (c.kind = 'group' or auth.uid() = c.member_a or auth.uid() = c.member_b)
  )
);

-- Edit is limited to the author and plain-text messages. The function is
-- SECURITY DEFINER because authenticated clients receive no table UPDATE grant.
create or replace function public.jicops_edit_chat_message(p_message_id uuid, p_body text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  target public.chat_messages%rowtype;
begin
  if auth.uid() is null or p_body is null or length(btrim(p_body)) = 0 or length(p_body) > 10000 then
    raise exception 'Enter a valid message';
  end if;

  select m.* into target
  from public.chat_messages m
  join public.chat_conversations c on c.id = m.conversation_id and c.group_id = m.group_id
  where m.id = p_message_id
    and m.sender_id = auth.uid()
    and m.message_type = 'text'
    and not m.deleted_for_everyone
    and public.is_group_member(c.group_id)
    and (c.kind = 'group' or auth.uid() = c.member_a or auth.uid() = c.member_b)
  for update of m;

  if target.id is null then raise exception 'Message cannot be edited'; end if;

  update public.chat_messages
  set body = btrim(p_body), edited_at = now()
  where id = p_message_id;
end;
$$;

create or replace function public.jicops_hide_chat_message_for_me(p_message_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  target public.chat_messages%rowtype;
begin
  if auth.uid() is null then raise exception 'Not authorised'; end if;

  select m.* into target
  from public.chat_messages m
  join public.chat_conversations c on c.id = m.conversation_id and c.group_id = m.group_id
  where m.id = p_message_id
    and public.is_group_member(c.group_id)
    and (c.kind = 'group' or auth.uid() = c.member_a or auth.uid() = c.member_b);

  if target.id is null then raise exception 'Message is not available'; end if;

  insert into public.chat_message_user_deletions(message_id, profile_id)
  values (p_message_id, auth.uid())
  on conflict (message_id, profile_id) do nothing;
end;
$$;

-- Returns the previous private attachment path so the sender's client can
-- remove its own object from Storage after the message has been tombstoned.
create or replace function public.jicops_delete_chat_message_for_everyone(p_message_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  target public.chat_messages%rowtype;
begin
  if auth.uid() is null then raise exception 'Not authorised'; end if;

  select m.* into target
  from public.chat_messages m
  join public.chat_conversations c on c.id = m.conversation_id and c.group_id = m.group_id
  where m.id = p_message_id
    and m.sender_id = auth.uid()
    and not m.deleted_for_everyone
    and public.is_group_member(c.group_id)
    and (c.kind = 'group' or auth.uid() = c.member_a or auth.uid() = c.member_b)
  for update of m;

  if target.id is null then raise exception 'Only your own available messages can be deleted for everyone'; end if;

  update public.chat_messages
  set body = null,
      attachment_path = null,
      attachment_mime = null,
      attachment_size = null,
      mentions = '{}'::uuid[],
      deleted_for_everyone = true,
      deleted_at = now()
  where id = p_message_id;

  delete from public.chat_message_pins where message_id = p_message_id;
  return target.attachment_path;
end;
$$;

create or replace function public.jicops_pin_chat_message(p_message_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  target public.chat_messages%rowtype;
begin
  if auth.uid() is null then raise exception 'Not authorised'; end if;

  select m.* into target
  from public.chat_messages m
  join public.chat_conversations c on c.id = m.conversation_id and c.group_id = m.group_id
  where m.id = p_message_id
    and not m.deleted_for_everyone
    and public.is_group_member(c.group_id)
    and (c.kind = 'group' or auth.uid() = c.member_a or auth.uid() = c.member_b);

  if target.id is null then raise exception 'Message cannot be pinned'; end if;

  insert into public.chat_message_pins(conversation_id, group_id, message_id, pinned_by)
  values (target.conversation_id, target.group_id, target.id, auth.uid())
  on conflict (conversation_id, message_id) do nothing;
end;
$$;

create or replace function public.jicops_unpin_chat_message(p_message_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  target public.chat_messages%rowtype;
begin
  if auth.uid() is null then raise exception 'Not authorised'; end if;

  select m.* into target
  from public.chat_messages m
  join public.chat_conversations c on c.id = m.conversation_id and c.group_id = m.group_id
  where m.id = p_message_id
    and public.is_group_member(c.group_id)
    and (c.kind = 'group' or auth.uid() = c.member_a or auth.uid() = c.member_b);

  if target.id is null then raise exception 'Message is not available'; end if;

  delete from public.chat_message_pins
  where conversation_id = target.conversation_id and message_id = p_message_id;
end;
$$;

revoke all on function public.jicops_edit_chat_message(uuid, text) from public, anon, authenticated;
revoke all on function public.jicops_hide_chat_message_for_me(uuid) from public, anon, authenticated;
revoke all on function public.jicops_delete_chat_message_for_everyone(uuid) from public, anon, authenticated;
revoke all on function public.jicops_pin_chat_message(uuid) from public, anon, authenticated;
revoke all on function public.jicops_unpin_chat_message(uuid) from public, anon, authenticated;
grant execute on function public.jicops_edit_chat_message(uuid, text) to authenticated;
grant execute on function public.jicops_hide_chat_message_for_me(uuid) to authenticated;
grant execute on function public.jicops_delete_chat_message_for_everyone(uuid) to authenticated;
grant execute on function public.jicops_pin_chat_message(uuid) to authenticated;
grant execute on function public.jicops_unpin_chat_message(uuid) to authenticated;


-- Keep the conversation list ordered by the latest edit/delete as well as sends.
drop trigger if exists jicops_chat_message_touch_conversation_update on public.chat_messages;
create trigger jicops_chat_message_touch_conversation_update
after update of body, edited_at, deleted_for_everyone on public.chat_messages
for each row execute function public.jicops_touch_chat_conversation();

-- Let open chat windows refresh after edits/deletes and pin changes.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_message_pins'
  ) then
    alter publication supabase_realtime add table public.chat_message_pins;
  end if;
end;
$$;
