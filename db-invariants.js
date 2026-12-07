export function applyDatabaseInvariants(db) {
  const names = [
    'trg_giveaway_valid_status_insert',
    'trg_giveaway_valid_status_update',
    'trg_giveaway_status_transition',
    'trg_giveaway_ai_ready_insert',
    'trg_giveaway_ai_ready_update',
    'trg_giveaway_create_key_valid_insert',
    'trg_giveaway_create_key_immutable',
    'trg_giveaway_valid_timezone_insert',
    'trg_giveaway_valid_timezone_update',
    'trg_giveaway_terms_lock',
    'trg_giveaway_no_delete_history',
    'trg_participant_valid_insert',
    'trg_participant_identity_immutable',
    'trg_finished_giveaway_immutable',
    'trg_draw_commitment_lock',
    'trg_winner_valid_insert',
    'trg_draw_valid_insert',
    'trg_participant_no_delete_after_draw',
    'trg_winner_no_insert_after_draw',
    'trg_participant_no_update_after_draw',
    'trg_winner_no_update_after_finish',
    'trg_winner_no_delete_after_finish',
    'trg_draw_no_update',
    'trg_draw_no_delete',
    'trg_giveaway_events_no_update',
    'trg_giveaway_events_no_delete',
    'trg_chat_message_valid_insert',
    'trg_notification_outbox_valid_insert',
    'trg_notification_outbox_valid_update',
    'trg_giveaway_organizer_valid_insert',
    'trg_giveaway_organizer_valid_update',
    'trg_channel_valid_insert',
    'trg_channel_valid_update',
    'trg_web_session_valid_insert',
    'trg_web_session_valid_update',
    'trg_admin_code_valid_insert',
    'trg_admin_code_valid_update',
    'trg_bot_state_valid_insert',
    'trg_bot_state_valid_update'
  ];

  const tx = db.transaction(() => {
    for (const name of names) db.exec(`DROP TRIGGER IF EXISTS ${name}`);
    db.exec(`
      CREATE TRIGGER trg_giveaway_valid_status_insert BEFORE INSERT ON giveaways
      WHEN NEW.status NOT IN ('pending','active','suspended','rejected','finished','completed')
      BEGIN SELECT RAISE(ABORT,'invalid_giveaway_status'); END;

      CREATE TRIGGER trg_giveaway_valid_status_update BEFORE UPDATE OF status ON giveaways
      WHEN NEW.status NOT IN ('pending','active','suspended','rejected','finished','completed')
      BEGIN SELECT RAISE(ABORT,'invalid_giveaway_status'); END;

      CREATE TRIGGER trg_giveaway_status_transition BEFORE UPDATE OF status ON giveaways
      WHEN NEW.status<>OLD.status AND NOT (
        (OLD.status='pending' AND NEW.status IN ('active','rejected')) OR
        (OLD.status='active' AND NEW.status IN ('pending','suspended','rejected','finished')) OR
        (OLD.status='suspended' AND NEW.status IN ('active','pending','rejected')) OR
        (OLD.status='rejected' AND NEW.status IN ('active','pending'))
      )
      BEGIN SELECT RAISE(ABORT,'invalid_giveaway_status_transition'); END;

      CREATE TRIGGER trg_giveaway_ai_ready_insert BEFORE INSERT ON giveaways
      WHEN NEW.status='active' AND (
        COALESCE(trim(NEW.image_url),'')='' OR NEW.image_url NOT GLOB '/api/giveaways/[0-9]*/image' OR
        COALESCE(trim(NEW.image_path),'')='' OR NOT (NEW.image_path GLOB '[0-9]*.jpg' OR NEW.image_path GLOB '[0-9]*.png' OR NEW.image_path GLOB '[0-9]*.webp') OR
        COALESCE(NEW.image_mime,'') NOT IN ('image/jpeg','image/png','image/webp') OR COALESCE(NEW.image_token,'')<>'' OR
        COALESCE(NEW.image_ai_version,'') NOT IN ('manual-crop-v1','rg-u2netp-v1') OR COALESCE(trim(NEW.image_ai_processed_at),'')=''
      )
      BEGIN SELECT RAISE(ABORT,'giveaway_image_required'); END;

      CREATE TRIGGER trg_giveaway_ai_ready_update BEFORE UPDATE OF status,image_url,image_token,image_path,image_mime,image_ai_version,image_ai_processed_at ON giveaways
      WHEN NEW.status='active' AND (
        COALESCE(trim(NEW.image_url),'')='' OR NEW.image_url NOT GLOB '/api/giveaways/[0-9]*/image' OR
        COALESCE(trim(NEW.image_path),'')='' OR NOT (NEW.image_path GLOB '[0-9]*.jpg' OR NEW.image_path GLOB '[0-9]*.png' OR NEW.image_path GLOB '[0-9]*.webp') OR
        COALESCE(NEW.image_mime,'') NOT IN ('image/jpeg','image/png','image/webp') OR COALESCE(NEW.image_token,'')<>'' OR
        COALESCE(NEW.image_ai_version,'') NOT IN ('manual-crop-v1','rg-u2netp-v1') OR COALESCE(trim(NEW.image_ai_processed_at),'')=''
      )
      BEGIN SELECT RAISE(ABORT,'giveaway_image_required'); END;

      CREATE TRIGGER trg_giveaway_create_key_valid_insert BEFORE INSERT ON giveaways
      WHEN COALESCE(NEW.create_request_key,'')<>'' AND (
        length(NEW.create_request_key)<>36 OR
        substr(NEW.create_request_key,9,1)<>'-' OR substr(NEW.create_request_key,14,1)<>'-' OR
        substr(NEW.create_request_key,19,1)<>'-' OR substr(NEW.create_request_key,24,1)<>'-' OR
        length(replace(NEW.create_request_key,'-',''))<>32 OR
        NEW.create_request_key GLOB '*[^0-9a-f-]*' OR replace(NEW.create_request_key,'-','') GLOB '*[^0-9a-f]*' OR lower(NEW.create_request_key)<>NEW.create_request_key OR
        COALESCE(NEW.organizer_id,'')=''
      )
      BEGIN SELECT RAISE(ABORT,'invalid_create_request_key'); END;

      CREATE TRIGGER trg_giveaway_create_key_immutable BEFORE UPDATE OF create_request_key ON giveaways
      WHEN COALESCE(NEW.create_request_key,'')<>COALESCE(OLD.create_request_key,'')
      BEGIN SELECT RAISE(ABORT,'create_request_key_immutable'); END;

      CREATE TRIGGER trg_giveaway_valid_timezone_insert BEFORE INSERT ON giveaways
      WHEN COALESCE(NEW.timezone_offset,180) <> 180
      BEGIN SELECT RAISE(ABORT,'invalid_giveaway_timezone'); END;

      CREATE TRIGGER trg_giveaway_valid_timezone_update BEFORE UPDATE OF timezone_offset ON giveaways
      WHEN COALESCE(NEW.timezone_offset,180) <> 180
      BEGIN SELECT RAISE(ABORT,'invalid_giveaway_timezone'); END;

      CREATE TRIGGER trg_giveaway_terms_lock BEFORE UPDATE OF title,description,city,prize,end_date,end_time,winners_count,delivery_type,image_url,image_token,image_path,image_mime,image_ai_version,image_ai_processed_at,channel_url,channel_chat_id,organizer_id,winner_mode,timezone_offset ON giveaways
      WHEN EXISTS(SELECT 1 FROM giveaway_participants p WHERE p.giveaway_id=OLD.id)
       AND (
         COALESCE(NEW.title,'')<>COALESCE(OLD.title,'') OR
         COALESCE(NEW.description,'')<>COALESCE(OLD.description,'') OR
         COALESCE(NEW.city,'')<>COALESCE(OLD.city,'') OR
         COALESCE(NEW.prize,'')<>COALESCE(OLD.prize,'') OR
         COALESCE(NEW.end_date,'')<>COALESCE(OLD.end_date,'') OR
         COALESCE(NEW.end_time,'')<>COALESCE(OLD.end_time,'') OR
         COALESCE(NEW.winners_count,0)<>COALESCE(OLD.winners_count,0) OR
         COALESCE(NEW.delivery_type,'')<>COALESCE(OLD.delivery_type,'') OR
         COALESCE(NEW.image_url,'')<>COALESCE(OLD.image_url,'') OR
         COALESCE(NEW.image_token,'')<>COALESCE(OLD.image_token,'') OR
         COALESCE(NEW.image_path,'')<>COALESCE(OLD.image_path,'') OR
         COALESCE(NEW.image_mime,'')<>COALESCE(OLD.image_mime,'') OR
         COALESCE(NEW.image_ai_version,'')<>COALESCE(OLD.image_ai_version,'') OR
         COALESCE(NEW.image_ai_processed_at,'')<>COALESCE(OLD.image_ai_processed_at,'') OR
         COALESCE(NEW.channel_url,'')<>COALESCE(OLD.channel_url,'') OR
         COALESCE(NEW.channel_chat_id,0)<>COALESCE(OLD.channel_chat_id,0) OR
         COALESCE(NEW.organizer_id,'')<>COALESCE(OLD.organizer_id,'') OR
         COALESCE(NEW.winner_mode,'')<>COALESCE(OLD.winner_mode,'') OR
         COALESCE(NEW.timezone_offset,0)<>COALESCE(OLD.timezone_offset,0)
       )
      BEGIN SELECT RAISE(ABORT,'giveaway_terms_locked'); END;

      CREATE TRIGGER trg_giveaway_no_delete_history BEFORE DELETE ON giveaways
      WHEN EXISTS(SELECT 1 FROM giveaway_participants p WHERE p.giveaway_id=OLD.id)
        OR EXISTS(SELECT 1 FROM giveaway_winners w WHERE w.giveaway_id=OLD.id)
        OR EXISTS(SELECT 1 FROM giveaway_draws d WHERE d.giveaway_id=OLD.id)
      BEGIN SELECT RAISE(ABORT,'giveaway_history_locked'); END;

      CREATE TRIGGER trg_participant_valid_insert BEFORE INSERT ON giveaway_participants
      WHEN COALESCE(NEW.user_id,'')=''
        OR NEW.user_id GLOB '*[^0-9]*'
        OR NOT EXISTS(SELECT 1 FROM users u WHERE u.max_user_id=NEW.user_id)
        OR NOT EXISTS(
          SELECT 1 FROM giveaways g
          WHERE g.id=NEW.giveaway_id
            AND g.status='active'
            AND datetime(g.end_date||' '||g.end_time,'-180 minutes')>datetime('now')
            AND COALESCE(g.organizer_id,'')<>COALESCE(NEW.user_id,'')
        )
      BEGIN SELECT RAISE(ABORT,'participant_not_allowed'); END;

      CREATE TRIGGER trg_finished_giveaway_immutable BEFORE UPDATE ON giveaways
      WHEN OLD.status IN ('finished','completed') AND (
        NEW.status<>OLD.status OR
        COALESCE(NEW.title,'')<>COALESCE(OLD.title,'') OR
        COALESCE(NEW.description,'')<>COALESCE(OLD.description,'') OR
        COALESCE(NEW.city,'')<>COALESCE(OLD.city,'') OR
        COALESCE(NEW.prize,'')<>COALESCE(OLD.prize,'') OR
        COALESCE(NEW.end_date,'')<>COALESCE(OLD.end_date,'') OR
        COALESCE(NEW.end_time,'')<>COALESCE(OLD.end_time,'') OR
        COALESCE(NEW.winners_count,0)<>COALESCE(OLD.winners_count,0) OR
        COALESCE(NEW.delivery_type,'')<>COALESCE(OLD.delivery_type,'') OR
        COALESCE(NEW.image_url,'')<>COALESCE(OLD.image_url,'') OR
        COALESCE(NEW.image_token,'')<>COALESCE(OLD.image_token,'') OR
        COALESCE(NEW.image_path,'')<>COALESCE(OLD.image_path,'') OR
        COALESCE(NEW.image_mime,'')<>COALESCE(OLD.image_mime,'') OR
        COALESCE(NEW.image_ai_version,'')<>COALESCE(OLD.image_ai_version,'') OR
        COALESCE(NEW.image_ai_processed_at,'')<>COALESCE(OLD.image_ai_processed_at,'') OR
        COALESCE(NEW.channel_url,'')<>COALESCE(OLD.channel_url,'') OR
        COALESCE(NEW.channel_chat_id,0)<>COALESCE(OLD.channel_chat_id,0) OR
        COALESCE(NEW.organizer_id,'')<>COALESCE(OLD.organizer_id,'') OR
        COALESCE(NEW.winner_mode,'')<>COALESCE(OLD.winner_mode,'') OR
        COALESCE(NEW.timezone_offset,0)<>COALESCE(OLD.timezone_offset,0) OR
        COALESCE(NEW.suspended_reason,'')<>COALESCE(OLD.suspended_reason,'') OR
        COALESCE(NEW.suspended_at,'')<>COALESCE(OLD.suspended_at,'') OR
        COALESCE(NEW.draw_seed_secret,'')<>COALESCE(OLD.draw_seed_secret,'') OR
        COALESCE(NEW.draw_seed_commitment,'')<>COALESCE(OLD.draw_seed_commitment,'') OR
        COALESCE(NEW.draw_seed_committed_at,'')<>COALESCE(OLD.draw_seed_committed_at,'') OR
        COALESCE(NEW.draw_protocol_version,1)<>COALESCE(OLD.draw_protocol_version,1)
      )
      BEGIN SELECT RAISE(ABORT,'finished_giveaway_immutable'); END;

      CREATE TRIGGER trg_draw_commitment_lock BEFORE UPDATE OF draw_seed_secret,draw_seed_commitment,draw_seed_committed_at,draw_protocol_version ON giveaways
      WHEN (
        COALESCE(NEW.draw_seed_secret,'')<>COALESCE(OLD.draw_seed_secret,'') OR
        COALESCE(NEW.draw_seed_commitment,'')<>COALESCE(OLD.draw_seed_commitment,'') OR
        COALESCE(NEW.draw_seed_committed_at,'')<>COALESCE(OLD.draw_seed_committed_at,'') OR
        COALESCE(NEW.draw_protocol_version,1)<>COALESCE(OLD.draw_protocol_version,1)
      ) AND (
        EXISTS(SELECT 1 FROM giveaway_participants p WHERE p.giveaway_id=OLD.id)
        OR (OLD.status IN ('active','suspended','rejected','finished','completed') AND NEW.status<>'pending')
      )
      BEGIN SELECT RAISE(ABORT,'draw_commitment_locked'); END;

      CREATE TRIGGER trg_winner_valid_insert BEFORE INSERT ON giveaway_winners
      WHEN NOT EXISTS(
        SELECT 1
        FROM giveaways g
        JOIN giveaway_participants p ON p.giveaway_id=g.id AND p.user_id=NEW.user_id
        WHERE g.id=NEW.giveaway_id
          AND g.status IN ('finished','completed')
          AND p.eligible_at_draw=1
          AND COALESCE(g.organizer_id,'')<>COALESCE(NEW.user_id,'')
      )
      BEGIN SELECT RAISE(ABORT,'winner_not_eligible'); END;

      CREATE TRIGGER trg_draw_valid_insert BEFORE INSERT ON giveaway_draws
      WHEN NOT EXISTS(SELECT 1 FROM giveaways g WHERE g.id=NEW.giveaway_id AND g.status IN ('finished','completed'))
        OR NEW.participants_count<0
        OR NEW.eligible_participants_count<0
        OR NEW.ineligible_participants_count<0
        OR NEW.eligibility_verified<>1
        OR NEW.protocol_version NOT IN (1,2,3)
        OR (NEW.protocol_version IN (2,3) AND (
          length(COALESCE(NEW.draw_seed_reveal,''))<>64
          OR length(COALESCE(NEW.draw_commitment,''))<>64
          OR length(COALESCE(NEW.draw_randomness_hash,''))<>64
          OR length(COALESCE(NEW.draw_material_hash,''))<>64
          OR COALESCE(NEW.algorithm,'')<>CASE NEW.protocol_version WHEN 3 THEN 'hmac-sha256-weighted-without-replacement-v3' ELSE 'hmac-sha256-fisher-yates-v2' END
          OR COALESCE(NEW.draw_commitment,'')<>COALESCE((SELECT g.draw_seed_commitment FROM giveaways g WHERE g.id=NEW.giveaway_id),'')
          OR COALESCE((SELECT g.draw_protocol_version FROM giveaways g WHERE g.id=NEW.giveaway_id),1)<>NEW.protocol_version
        ))
        OR (COALESCE((SELECT g.draw_protocol_version FROM giveaways g WHERE g.id=NEW.giveaway_id),1)=3 AND NEW.protocol_version<>3)
        OR (NEW.protocol_version=3 AND (CASE WHEN json_valid(NEW.bonus_weights_json)=0 THEN 1 ELSE (
          length(NEW.bonus_weights_hash)<>64 OR json_type(NEW.bonus_weights_json)<>'array'
          OR json_array_length(NEW.bonus_weights_json)<>NEW.participants_count
          OR (SELECT COUNT(DISTINCT json_extract(j.value,'$[0]')) FROM json_each(NEW.bonus_weights_json) j)<>NEW.participants_count
          OR EXISTS(SELECT 1 FROM json_each(NEW.bonus_weights_json) j WHERE json_type(j.value)<>'array' OR json_array_length(j.value)<>3 OR json_type(j.value,'$[0]')<>'text' OR json_type(j.value,'$[1]')<>'integer' OR json_extract(j.value,'$[1]') NOT BETWEEN 1 AND 201 OR json_type(j.value,'$[2]')<>'integer' OR json_extract(j.value,'$[2]') NOT IN (0,1) OR NOT EXISTS(SELECT 1 FROM giveaway_participants p WHERE p.giveaway_id=NEW.giveaway_id AND p.user_id=json_extract(j.value,'$[0]') AND p.eligible_at_draw=json_extract(j.value,'$[2]')))
          OR EXISTS(SELECT 1 FROM json_each(NEW.bonus_weights_json) j WHERE json_extract(j.value,'$[1]')<>1+(SELECT COALESCE(SUM(a.amount),0) FROM rg_bonus_awards a WHERE a.giveaway_id=NEW.giveaway_id AND a.user_id=json_extract(j.value,'$[0]')))
          OR NEW.eligible_participants_count<>(SELECT COUNT(*) FROM json_each(NEW.bonus_weights_json) j WHERE json_extract(j.value,'$[2]')=1)
          OR NEW.total_ticket_count<>(SELECT COALESCE(SUM(json_extract(j.value,'$[1]')),0) FROM json_each(NEW.bonus_weights_json) j)
          OR NEW.eligible_ticket_count<>(SELECT COALESCE(SUM(CASE WHEN json_extract(j.value,'$[2]')=1 THEN json_extract(j.value,'$[1]') ELSE 0 END),0) FROM json_each(NEW.bonus_weights_json) j)
        ) END))
        OR NEW.eligible_participants_count+NEW.ineligible_participants_count<>NEW.participants_count
        OR NEW.participants_count<>(SELECT COUNT(*) FROM giveaway_participants p WHERE p.giveaway_id=NEW.giveaway_id)
        OR json_valid(COALESCE(NEW.winners_json,''))<>1
        OR json_type(NEW.winners_json)<>'array'
        OR json_array_length(NEW.winners_json)<>(SELECT COUNT(*) FROM giveaway_winners w WHERE w.giveaway_id=NEW.giveaway_id)
        OR EXISTS(
          SELECT 1 FROM json_each(NEW.winners_json) j
          WHERE NOT EXISTS(
            SELECT 1 FROM giveaway_winners w
            WHERE w.giveaway_id=NEW.giveaway_id AND w.user_id=CAST(j.value AS TEXT)
          )
        )
      BEGIN SELECT RAISE(ABORT,'invalid_draw_record'); END;

      CREATE TRIGGER trg_participant_identity_immutable BEFORE UPDATE OF id,giveaway_id,user_id,created_at ON giveaway_participants
      WHEN NEW.id IS NOT OLD.id OR NEW.giveaway_id IS NOT OLD.giveaway_id OR NEW.user_id IS NOT OLD.user_id OR NEW.created_at IS NOT OLD.created_at
      BEGIN SELECT RAISE(ABORT,'participant_identity_immutable'); END;

      CREATE TRIGGER trg_participant_no_delete_after_draw BEFORE DELETE ON giveaway_participants
      BEGIN SELECT RAISE(ABORT,'participant_history_locked'); END;

      CREATE TRIGGER trg_participant_no_update_after_draw BEFORE UPDATE ON giveaway_participants
      WHEN EXISTS(SELECT 1 FROM giveaway_draws d WHERE d.giveaway_id=OLD.giveaway_id)
      BEGIN SELECT RAISE(ABORT,'participant_history_locked'); END;

      CREATE TRIGGER trg_winner_no_insert_after_draw BEFORE INSERT ON giveaway_winners
      WHEN EXISTS(SELECT 1 FROM giveaway_draws d WHERE d.giveaway_id=NEW.giveaway_id)
      BEGIN SELECT RAISE(ABORT,'winner_history_locked'); END;

      CREATE TRIGGER trg_winner_no_update_after_finish BEFORE UPDATE ON giveaway_winners
      BEGIN SELECT RAISE(ABORT,'winner_history_locked'); END;

      CREATE TRIGGER trg_winner_no_delete_after_finish BEFORE DELETE ON giveaway_winners
      WHEN EXISTS(SELECT 1 FROM giveaways g WHERE g.id=OLD.giveaway_id AND g.status IN ('finished','completed'))
      BEGIN SELECT RAISE(ABORT,'winner_history_locked'); END;

      CREATE TRIGGER trg_draw_no_update BEFORE UPDATE ON giveaway_draws
      BEGIN SELECT RAISE(ABORT,'draw_history_locked'); END;

      CREATE TRIGGER trg_draw_no_delete BEFORE DELETE ON giveaway_draws
      BEGIN SELECT RAISE(ABORT,'draw_history_locked'); END;

      CREATE TRIGGER trg_giveaway_events_no_update BEFORE UPDATE ON giveaway_events
      BEGIN SELECT RAISE(ABORT,'giveaway_event_immutable'); END;

      CREATE TRIGGER trg_giveaway_events_no_delete BEFORE DELETE ON giveaway_events
      BEGIN SELECT RAISE(ABORT,'giveaway_event_immutable'); END;

      CREATE TRIGGER trg_chat_message_valid_insert BEFORE INSERT ON chat_messages
      WHEN NOT EXISTS(SELECT 1 FROM giveaways g WHERE g.id=NEW.giveaway_id)
        OR COALESCE(NEW.sender_id,'')=''
        OR NEW.sender_id GLOB '*[^0-9]*'
        OR COALESCE(NEW.thread_user_id,'')=''
        OR NEW.thread_user_id GLOB '*[^0-9]*'
        OR NOT EXISTS(SELECT 1 FROM giveaway_participants p WHERE p.giveaway_id=NEW.giveaway_id AND p.user_id=NEW.thread_user_id)
        OR NOT EXISTS(
          SELECT 1 FROM giveaways g
          WHERE g.id=NEW.giveaway_id
            AND (COALESCE(g.organizer_id,'')=NEW.sender_id OR NEW.sender_id=NEW.thread_user_id)
        )
        OR length(trim(COALESCE(NEW.message,'')))=0
        OR length(NEW.message)>2000
      BEGIN SELECT RAISE(ABORT,'invalid_chat_message'); END;

      CREATE TRIGGER trg_notification_outbox_valid_insert BEFORE INSERT ON notification_outbox
      WHEN COALESCE(NEW.event_key,'')=''
        OR COALESCE(NEW.user_id,'')=''
        OR NEW.user_id GLOB '*[^0-9]*'
        OR length(COALESCE(NEW.message,''))=0
        OR length(NEW.message)>12000
        OR NEW.format NOT IN ('html','plain')
        OR NEW.status NOT IN ('pending','sending','sent','failed','uncertain','dismissed')
        OR NEW.attempts<0
        OR NEW.next_attempt_at<0
      BEGIN SELECT RAISE(ABORT,'invalid_notification_outbox'); END;

      CREATE TRIGGER trg_notification_outbox_valid_update BEFORE UPDATE ON notification_outbox
      WHEN COALESCE(NEW.event_key,'')=''
        OR COALESCE(NEW.user_id,'')=''
        OR NEW.user_id GLOB '*[^0-9]*'
        OR length(COALESCE(NEW.message,''))=0
        OR length(NEW.message)>12000
        OR NEW.format NOT IN ('html','plain')
        OR NEW.status NOT IN ('pending','sending','sent','failed','uncertain','dismissed')
        OR NEW.attempts<0
        OR NEW.next_attempt_at<0
      BEGIN SELECT RAISE(ABORT,'invalid_notification_outbox'); END;

      CREATE TRIGGER trg_giveaway_organizer_valid_insert BEFORE INSERT ON giveaways
      WHEN COALESCE(NEW.organizer_id,'')<>'' AND (
        NEW.organizer_id GLOB '*[^0-9]*'
        OR NOT EXISTS(SELECT 1 FROM users u WHERE u.max_user_id=NEW.organizer_id)
      )
      BEGIN SELECT RAISE(ABORT,'invalid_giveaway_organizer'); END;

      CREATE TRIGGER trg_giveaway_organizer_valid_update BEFORE UPDATE OF organizer_id ON giveaways
      WHEN COALESCE(NEW.organizer_id,'')<>'' AND (
        NEW.organizer_id GLOB '*[^0-9]*'
        OR NOT EXISTS(SELECT 1 FROM users u WHERE u.max_user_id=NEW.organizer_id)
      )
      BEGIN SELECT RAISE(ABORT,'invalid_giveaway_organizer'); END;

      CREATE TRIGGER trg_channel_valid_insert BEFORE INSERT ON channels
      WHEN NEW.chat_id=0
        OR COALESCE(NEW.owner_user_id,'')=''
        OR NEW.owner_user_id GLOB '*[^0-9]*'
        OR NEW.is_channel NOT IN (0,1)
        OR NEW.bot_is_admin NOT IN (0,1)
        OR NEW.active NOT IN (0,1)
      BEGIN SELECT RAISE(ABORT,'invalid_channel_record'); END;

      CREATE TRIGGER trg_channel_valid_update BEFORE UPDATE ON channels
      WHEN NEW.chat_id=0
        OR COALESCE(NEW.owner_user_id,'')=''
        OR NEW.owner_user_id GLOB '*[^0-9]*'
        OR NEW.is_channel NOT IN (0,1)
        OR NEW.bot_is_admin NOT IN (0,1)
        OR NEW.active NOT IN (0,1)
      BEGIN SELECT RAISE(ABORT,'invalid_channel_record'); END;

      CREATE TRIGGER trg_web_session_valid_insert BEFORE INSERT ON web_sessions
      WHEN length(COALESCE(NEW.token_hash,''))<>64
        OR NEW.token_hash GLOB '*[^0-9a-f]*'
        OR COALESCE(NEW.user_id,'')=''
        OR NEW.user_id GLOB '*[^0-9]*'
        OR NEW.is_admin NOT IN (0,1)
        OR NEW.expires_at<=0
      BEGIN SELECT RAISE(ABORT,'invalid_web_session'); END;

      CREATE TRIGGER trg_web_session_valid_update BEFORE UPDATE ON web_sessions
      WHEN length(COALESCE(NEW.token_hash,''))<>64
        OR NEW.token_hash GLOB '*[^0-9a-f]*'
        OR COALESCE(NEW.user_id,'')=''
        OR NEW.user_id GLOB '*[^0-9]*'
        OR NEW.is_admin NOT IN (0,1)
        OR NEW.expires_at<=0
      BEGIN SELECT RAISE(ABORT,'invalid_web_session'); END;

      CREATE TRIGGER trg_admin_code_valid_insert BEFORE INSERT ON admin_login_codes
      WHEN length(COALESCE(NEW.code_hash,''))<>64
        OR NEW.code_hash GLOB '*[^0-9a-f]*'
        OR NEW.used NOT IN (0,1)
        OR NEW.expires_at<=0
      BEGIN SELECT RAISE(ABORT,'invalid_admin_code'); END;

      CREATE TRIGGER trg_admin_code_valid_update BEFORE UPDATE ON admin_login_codes
      WHEN length(COALESCE(NEW.code_hash,''))<>64
        OR NEW.code_hash GLOB '*[^0-9a-f]*'
        OR NEW.used NOT IN (0,1)
        OR NEW.expires_at<=0
      BEGIN SELECT RAISE(ABORT,'invalid_admin_code'); END;

      CREATE TRIGGER trg_bot_state_valid_insert BEFORE INSERT ON bot_states
      WHEN COALESCE(NEW.user_id,'')=''
        OR NEW.user_id GLOB '*[^0-9]*'
        OR NEW.updated_at<=0
        OR json_valid(COALESCE(NEW.state_json,''))<>1
        OR length(NEW.state_json)>100000
      BEGIN SELECT RAISE(ABORT,'invalid_bot_state'); END;

      CREATE TRIGGER trg_bot_state_valid_update BEFORE UPDATE ON bot_states
      WHEN COALESCE(NEW.user_id,'')=''
        OR NEW.user_id GLOB '*[^0-9]*'
        OR NEW.updated_at<=0
        OR json_valid(COALESCE(NEW.state_json,''))<>1
        OR length(NEW.state_json)>100000
      BEGIN SELECT RAISE(ABORT,'invalid_bot_state'); END;
    `);
  });
  tx.immediate();
}
