-- Kat Coin Donation/Transfer Feature

create or replace function public.transfer_kat_coin(
  p_from_user_id uuid,
  p_to_user_id uuid,
  p_amount integer,
  p_project_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from_balance integer;
  v_to_balance integer;
  v_to_user_exists boolean;
  v_self_transfer boolean := false;
begin
  -- Prevent self-transfer
  if p_from_user_id = p_to_user_id then
    raise exception 'SELF_TRANSFER_NOT_ALLOWED';
  end if;

  -- Validate amount
  if p_amount <= 0 then
    raise exception 'INVALID_AMOUNT';
  end if;

  if p_amount > 10000 then
    raise exception 'AMOUNT_TOO_LARGE';
  end if;

  -- Ensure both wallets exist
  perform public.ensure_profile_decoration_wallet(p_from_user_id);
  perform public.ensure_profile_decoration_wallet(p_to_user_id);

  -- Check if target user exists
  select exists(select 1 from auth.users where id = p_to_user_id) into v_to_user_exists;
  if not v_to_user_exists then
    raise exception 'RECIPIENT_NOT_FOUND';
  end if;

  -- Lock sender wallet first to prevent race conditions
  select balance into v_from_balance
  from public.profile_decoration_wallets
  where user_id = p_from_user_id
  for update;

  if v_from_balance < p_amount then
    raise exception 'INSUFFICIENT_BALANCE';
  end if;

  -- Lock recipient wallet
  select balance into v_to_balance
  from public.profile_decoration_wallets
  where user_id = p_to_user_id
  for update;

  -- Deduct from sender
  update public.profile_decoration_wallets
  set balance = balance - p_amount
  where user_id = p_from_user_id
  returning balance into v_from_balance;

  -- Add to recipient
  update public.profile_decoration_wallets
  set balance = balance + p_amount
  where user_id = p_to_user_id
  returning balance into v_to_balance;

  -- Record audit ledger entries
  insert into public.kat_coin_ledger (user_id, amount, balance_after, reason)
  values
    (p_from_user_id, -p_amount, v_from_balance, 'donate:' || p_to_user_id),
    (p_to_user_id, p_amount, v_to_balance, 'donate_received:' || p_from_user_id);

  -- Record donation for project tracking
  if p_project_id is not null then
    insert into public.project_kat_coin_donations (project_id, from_user_id, to_user_id, amount)
    values (p_project_id, p_from_user_id, p_to_user_id, p_amount);
  end if;

  return jsonb_build_object(
    'success', true,
    'senderBalance', v_from_balance,
    'recipientBalance', v_to_balance,
    'amount', p_amount
  );
end;
$$;

revoke all on function public.transfer_kat_coin(uuid, uuid, integer, uuid) from public, anon, authenticated;
grant execute on function public.transfer_kat_coin(uuid, uuid, integer, uuid) to service_role;