-- Erases one connected account (a Facebook Page or an Instagram account) of one agency, and what
-- depends on it: the request to erase the data of docs/runbooks/cancellazione-dati.md, step 4.
--
-- From the Feedway folder on the VPS, as postgres (outside row level security):
--
--   ./scripts/compose.sh exec -T postgres psql -U postgres -d app -X \
--     -v org=<organization_id> -v account=<account id> -f - <scripts/sql/erase-social-account.sql
--
-- Without `-v confirm=yes` everything ends with ROLLBACK and only the numbers are shown; with it,
-- COMMIT. It stops, changing nothing, when a publishing of the account is under way or when a post
-- of the account has another destination not ended yet, to go out or being checked (the agency
-- decides first, step 3).
-- Run again after a COMMIT, it finds no account and does nothing.

\set ON_ERROR_STOP on
\set QUIET on
\pset footer off

\if :{?org}
\else
  \echo 'Manca -v org=<organization_id> (passo 3 del runbook).'
  do $$ begin raise exception 'missing -v org'; end $$;
\endif
\if :{?account}
\else
  \echo 'Manca -v account=<id dell''account> (passo 3 del runbook).'
  do $$ begin raise exception 'missing -v account'; end $$;
\endif

begin;

-- the arguments, as uuids: a mistyped one stops here
create temp table erase_args on commit drop as
  select (:'org')::uuid as org, (:'account')::uuid as account;

do $$
declare
  v_org uuid;
  v_account uuid;
  v_owner uuid;
  v_busy integer;
  v_others integer;
begin
  select org, account into v_org, v_account from erase_args;

  -- by id alone, so that an account of another agency is named instead of being skipped
  select s.organization_id into v_owner from social_accounts s where s.id = v_account for update;
  if v_owner is null then
    raise notice 'Nessun account % in Feedway: niente da cancellare.', v_account;
    return;
  end if;
  if v_owner <> v_org then
    raise exception 'L''account % è di un''altra agenzia (%), non di %: controlla -v org.',
      v_account, v_owner, v_org;
  end if;

  -- the posts, then the account's destinations and the other destinations of the same posts,
  -- locked until the end in the panel's and the worker's order (post, then destination): the
  -- worker cannot claim one between these checks and the delete
  perform 1 from posts p
    where p.organization_id = v_org
      and p.id in (select m.post_id from post_targets m
                   where m.organization_id = v_org and m.account_id = v_account)
    order by p.id
    for update;
  perform 1 from post_targets t
    where t.organization_id = v_org
      and t.post_id in (select m.post_id from post_targets m
                        where m.organization_id = v_org and m.account_id = v_account)
    order by t.id
    for update;

  -- a publishing under way: deleted now, the post could go out on Meta without Feedway knowing
  select count(*) into v_busy from post_targets t
    where t.organization_id = v_org and t.account_id = v_account
      and (t.status in ('preparing', 'ready', 'publishing', 'retrying', 'verifying', 'unknown')
           or t.claimed_until > now());
  if v_busy > 0 then
    raise exception 'Fermo, niente cambiato: % destinazioni su questo account sono in pubblicazione. Riprova tra un''ora.',
      v_busy;
  end if;

  -- another destination of the same post not ended yet (to go out, going out or being checked): the agency takes this account off the
  -- post from the panel first, so that the post's state stays right (runbook, step 3)
  select count(distinct o.post_id) into v_others from post_targets o
    where o.organization_id = v_org and o.account_id <> v_account
      and o.post_id in (select m.post_id from post_targets m
                        where m.organization_id = v_org and m.account_id = v_account)
      and o.status not in ('published', 'confirmed', 'problem', 'removed', 'failed', 'cancelled');
  if v_others > 0 then
    raise exception 'Fermo, niente cambiato: % post hanno altre destinazioni non ancora finite (da pubblicare, in pubblicazione o in verifica). Chiedi all''agenzia di togliere questo account da quei post (passo 3).',
      v_others;
  end if;
end $$;

-- the account's destinations, with their attempts (cascade)
create temp table erase_touched on commit drop as
  with gone as (
    delete from post_targets t using erase_args a
      where t.organization_id = a.org and t.account_id = a.account
      returning t.post_id
  )
  select post_id, count(*) as targets from gone group by post_id;

-- a post's state comes from its destinations (postStatusFromTargets, packages/domain): the checks
-- above leave only ended ones (published, confirmed, problem, removed, failed, cancelled), so the rule is
-- short. A post left with none goes back to draft
create temp table erase_states on commit drop as
  select p.id,
         case
           when not exists (select 1 from post_targets t where t.organization_id = p.organization_id
                              and t.post_id = p.id) then 'draft'
           when not exists (select 1 from post_targets t where t.organization_id = p.organization_id
                              and t.post_id = p.id and t.status <> 'cancelled') then 'cancelled'
           when exists (select 1 from post_targets t where t.organization_id = p.organization_id
                          and t.post_id = p.id and t.status = 'failed')
             then case when exists (select 1 from post_targets t
                                    where t.organization_id = p.organization_id and t.post_id = p.id
                                      and t.status not in ('failed', 'cancelled'))
                       then 'partial' else 'failed' end
           when exists (select 1 from post_targets t where t.organization_id = p.organization_id
                          and t.post_id = p.id and t.status = 'problem') then 'problem'
           when not exists (select 1 from post_targets t where t.organization_id = p.organization_id
                              and t.post_id = p.id and t.status not in ('removed', 'cancelled'))
             then 'removed'
           else 'published'
         end as status
    from posts p join erase_args a on p.organization_id = a.org
    where p.id in (select post_id from erase_touched);

-- every touched post gets a new version (its destinations changed) and its state again
update posts p set status = s.status, version = p.version + 1, updated_at = now()
  from erase_states s
  where p.id = s.id;

-- the saved groups of accounts have no foreign key
create temp table erase_groups on commit drop as
  with changed as (
    update account_groups g set account_ids = array_remove(g.account_ids, a.account),
                                updated_at = now()
      from erase_args a
      where g.organization_id = a.org and a.account = any(g.account_ids)
      returning g.id
  )
  select id from changed;

-- the statistics of the account (plan 12b): its days, followers, periods, posts and state go with
-- it (cascade); counted here to be shown
create temp table erase_stats on commit drop as
  select (select count(*) from account_stats_daily d, erase_args a
            where d.organization_id = a.org and d.social_account_id = a.account) as days,
         (select count(*) from post_stats p, erase_args a
            where p.organization_id = a.org and p.social_account_id = a.account) as posts;

-- the account, its place in the clients (workspace_accounts) and its statistics (cascade)
create temp table erase_gone on commit drop as
  with gone as (
    delete from social_accounts s using erase_args a
      where s.organization_id = a.org and s.id = a.account
      returning s.organization_id, s.connection_id
  )
  select organization_id, connection_id from gone;

-- the access token, only when no other account of the agency uses that connection
create temp table erase_connections on commit drop as
  with gone as (
    delete from account_connections c using erase_gone g
      where c.organization_id = g.organization_id and c.id = g.connection_id
        and not exists (select 1 from social_accounts s
                        where s.organization_id = c.organization_id and s.connection_id = c.id)
      returning c.id
  )
  select id from gone;

\pset title 'Cancellazione dell''account'
\x on
select (select count(*) from erase_gone) as "account cancellati",
       (select coalesce(sum(targets), 0) from erase_touched) as "destinazioni cancellate",
       (select count(*) from erase_states where status = 'draft') as "post in bozza, senza destinazioni",
       (select count(*) from erase_states where status <> 'draft') as "post con altre destinazioni",
       (select count(*) from erase_groups) as "gruppi di account cambiati",
       (select days from erase_stats) as "giorni di statistiche cancellati",
       (select posts from erase_stats) as "post delle statistiche cancellati",
       (select count(*) from erase_connections) as "collegamenti cancellati";
\x off
\pset title

-- the profile picture and the posts' thumbnails are files: they go after the COMMIT, with the
-- runbook's command (the night's clean-up would remove them a day later anyway)
select folder as "cartelle da togliere dopo il COMMIT"
  from erase_args,
       lateral (values (format('org/%s/accounts/%s/', org, account)),
                       (format('org/%s/insights/%s/', org, account))) as f(folder)
  where exists (select 1 from erase_gone);

-- only the exact word: psql would take t, 1, on or y as true too
\if :{?confirm}
  select :'confirm' = 'yes' as erase_confirmed \gset
\else
  \set erase_confirmed false
\endif
\if :erase_confirmed
  commit;
  \echo 'COMMIT: cancellazione fatta.'
\else
  rollback;
  \echo 'ROLLBACK: niente è cambiato. Se i numeri sono giusti, ripeti con -v confirm=yes.'
\endif
