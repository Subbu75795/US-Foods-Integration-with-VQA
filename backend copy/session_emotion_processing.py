# Session-Aware Emotion Processing Function
# This will be inserted into app.py

def process_session_emotion(session_id):
    """Process emotion/transcription for a specific session"""
    session = session_manager.get_session(session_id)
    logger.info(f"[EmotionThread] Starting emotion processing for session {session_id}")
    
    while session.emotion_thread_running:
        audio_frames = []
        start_time = time.time()
        
        # Collect audio chunks from session-specific queue
        while time.time() - start_time < BLOCK_SECONDS and session.emotion_thread_running:
            try:
                chunk = session.audio_queue.get(timeout=0.05)
                audio_frames.append(chunk)
            except Exception:
                if not session.emotion_thread_running:
                    break
        
        if audio_frames and session.emotion_thread_running:
            # Process the audio chunk for this session
            process_whisper_chunk_for_session(audio_frames, session_id)
        
        time.sleep(0.01)
    
    logger.info(f"[EmotionThread] Stopped emotion processing for session {session_id}")

def process_whisper_chunk_for_session(audio_frames, session_id):
    """Process whisper transcription and emotion for a specific session"""
    session = session_manager.get_session(session_id)
    
    try:
        audio_data = np.concatenate(audio_frames)
        if audio_data.ndim > 1:
            audio_data = audio_data[:, 0]
        
        energy = np.sqrt(np.mean(audio_data ** 2))
        
        if energy < 0.01:
            logger.debug(f\"[Whisper] Session {session_id}: Silence detected (low energy).\")
            return

        audio_int16 = (audio_data * 32767).astype(np.int16)
        
        with tempfile.NamedTemporaryFile(suffix=\".wav\", delete=False) as tmpfile:
            with wave.open(tmpfile, 'wb') as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(sample_rate)
                wf.writeframes(audio_int16.tobytes())
            temp_path = tmpfile.name
        
        try:
            result = model_manager.transcribe_safe(temp_path)
            transcript = result[\"text\"].strip()
            os.remove(temp_path)

            if transcript:
                emotion, prob = recognize_emotion(transcript)
                
                # Emit to session-specific room
                emotion_data_to_emit = {
                    'emotion': emotion,
                    'prob': prob,
                    'transcript': transcript,
                    'speaker': 'agent'
                }
                socketio.emit('emotion_data', emotion_data_to_emit, room=session_id)
                
                # Update session conversation
                if transcript not in session.transcript_buffer or not session.transcript_buffer:
                    session.transcript_buffer.append(transcript)
                    session.conversation_messages.append({'sender': 'Agent', 'text': transcript})
                    logger.info(f\"[Whisper] Session {session_id}: Transcript='{transcript}' | Emotion={emotion} ({prob:.2f})\")
                    
                    # Trigger guidance every 5 turns
                    turn_count = len([m for m in session.conversation_messages if m.get('sender') in ['Agent', 'Employee']])
                    if turn_count > 0 and turn_count % 5 == 0 and turn_count != session.last_guidance_turn_count:
                        session.last_guidance_turn_count = turn_count
                        trigger_guidance(session_id)
            else:
                logger.debug(f\"[Whisper] Session {session_id}: No transcript detected.\")
                
        except Exception as e:
            logger.error(f\"[Whisper] Session {session_id}: Error: {e}\")
            if os.path.exists(temp_path):
                os.remove(temp_path)
                
    except Exception as e:
        logger.error(f\"[Whisper] Session {session_id}: Error processing audio chunk: {e}\")
