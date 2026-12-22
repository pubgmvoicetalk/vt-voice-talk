import React, { useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import {
  AudioLines, Headphones, Mic, MicOff, Volume2, VolumeX, Plus,
  Users, Radio, Settings, Search, LogOut, ShieldCheck, Waves
} from "lucide-react";

const ROOMS = [
  { id: "lobby", name: "자유 수다방", game: "자유 대화", people: 8, max: 20, color: "violet", live: true },
  { id: "pubgm", name: "PUBG MOBILE 스쿼드", game: "PUBG MOBILE", people: 4, max: 8, color: "orange", live: true },
  { id: "minecraft", name: "마인크래프트", game: "Minecraft", people: 3, max: 10, color: "green", live: true },
  { id: "study", name: "공부 / 작업", game: "Study", people: 2, max: 6, color: "blue", live: false }
];

const SERVER_URL = import.meta.env.VITE_SIGNAL_SERVER || "http://localhost:3001";

export default function App() {
  const [activeRoom, setActiveRoom] = useState(null);
  const [micOn, setMicOn] = useState(true);
  const [noiseOn, setNoiseOn] = useState(true);
  const [connected, setConnected] = useState(false);
  const [status, setStatus] = useState("음성방을 선택해 입장하세요");
  const [members, setMembers] = useState([]);
  const [nickname, setNickname] = useState(() => localStorage.getItem("pv-name") || "게이머");
  const [showName, setShowName] = useState(!localStorage.getItem("pv-name"));
  const [error, setError] = useState("");
  const socketRef = useRef(null);
  const streamRef = useRef(null);
  const peersRef = useRef(new Map());
  const audioElsRef = useRef(new Map());

  useEffect(() => {
    return () => leaveRoom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function joinRoom(room) {
    if (activeRoom) leaveRoom();
    setError("");
    setStatus("마이크 권한을 확인하는 중...");
    setActiveRoom(room);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: noiseOn,
          autoGainControl: true
        },
        video: false
      });
      streamRef.current = stream;
      stream.getAudioTracks().forEach(t => t.enabled = micOn);
      const socket = io(SERVER_URL, { transports: ["websocket"] });
      socketRef.current = socket;

      socket.on("connect", () => {
        socket.emit("room:join", { roomId: room.id, nickname });
        setConnected(true);
        setStatus("음성방에 연결됨");
      });
      socket.on("room:members", list => setMembers(list));
      socket.on("peer:joined", async peer => {
        setMembers(prev => prev.some(x => x.id === peer.id) ? prev : [...prev, peer]);
        await createOffer(peer.id);
      });
      socket.on("peer:left", ({ id }) => {
        closePeer(id);
        setMembers(prev => prev.filter(x => x.id !== id));
      });
      socket.on("signal", async ({ from, data }) => handleSignal(from, data));
      socket.on("connect_error", () => {
        setConnected(false);
        setStatus("음성 서버에 연결할 수 없습니다");
        setError("시그널링 서버가 실행 중인지 확인하세요. 아래 README의 실행 방법을 참고하세요.");
      });
    } catch (e) {
      setStatus("마이크를 사용할 수 없습니다");
      setError(e.name === "NotAllowedError"
        ? "마이크 권한을 허용해야 음성방에 입장할 수 있습니다."
        : "마이크 장치에 접근하지 못했습니다. HTTPS 또는 localhost 환경인지 확인하세요.");
    }
  }

  function makePeer(id) {
    if (peersRef.current.has(id)) return peersRef.current.get(id);
    const pc = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }]
    });
    streamRef.current?.getTracks().forEach(track => pc.addTrack(track, streamRef.current));
    pc.onicecandidate = e => {
      if (e.candidate) socketRef.current?.emit("signal", { to: id, data: { candidate: e.candidate } });
    };
    pc.ontrack = e => {
      let audio = audioElsRef.current.get(id);
      if (!audio) {
        audio = new Audio();
        audio.autoplay = true;
        audioElsRef.current.set(id, audio);
      }
      audio.srcObject = e.streams[0];
      audio.play().catch(() => {});
    };
    peersRef.current.set(id, pc);
    return pc;
  }

  async function createOffer(id) {
    const pc = makePeer(id);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socketRef.current?.emit("signal", { to: id, data: { description: pc.localDescription } });
  }

  async function handleSignal(id, data) {
    const pc = makePeer(id);
    if (data.description) {
      await pc.setRemoteDescription(data.description);
      if (data.description.type === "offer") {
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socketRef.current?.emit("signal", { to: id, data: { description: pc.localDescription } });
      }
    }
    if (data.candidate) {
      try { await pc.addIceCandidate(data.candidate); } catch {}
    }
  }

  function closePeer(id) {
    peersRef.current.get(id)?.close();
    peersRef.current.delete(id);
    const audio = audioElsRef.current.get(id);
    if (audio) { audio.srcObject = null; audioElsRef.current.delete(id); }
  }

  function leaveRoom() {
    socketRef.current?.emit("room:leave");
    socketRef.current?.disconnect();
    socketRef.current = null;
    peersRef.current.forEach((_, id) => closePeer(id));
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
    setConnected(false);
    setMembers([]);
    setActiveRoom(null);
    setStatus("음성방을 선택해 입장하세요");
  }

  function toggleMic() {
    const next = !micOn;
    setMicOn(next);
    streamRef.current?.getAudioTracks().forEach(t => t.enabled = next);
  }

  async function toggleNoise() {
    const next = !noiseOn;
    setNoiseOn(next);
    if (!activeRoom || !streamRef.current) return;
    try {
      const old = streamRef.current;
      const replacement = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: next, autoGainControl: true },
        video: false
      });
      const newTrack = replacement.getAudioTracks()[0];
      newTrack.enabled = micOn;
      for (const pc of peersRef.current.values()) {
        const sender = pc.getSenders().find(s => s.track?.kind === "audio");
        if (sender) await sender.replaceTrack(newTrack);
      }
      old.getTracks().forEach(t => t.stop());
      streamRef.current = replacement;
    } catch {
      setError("노이즈 억제 설정을 변경하지 못했습니다. 브라우저가 해당 기능을 지원하는지 확인하세요.");
      setNoiseOn(!next);
    }
  }

  function saveName(value) {
    const clean = value.trim().slice(0, 20) || "게이머";
    setNickname(clean);
    localStorage.setItem("pv-name", clean);
    setShowName(false);
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark"><AudioLines size={22}/></div><span>PARA<span className="accent">VOICE</span></span></div>
        <div className="profile">
          <div className="avatar">P</div><div className="profile-copy"><b>{nickname}</b><small><i className="online-dot"/> 온라인</small></div>
          <button className="icon-btn" aria-label="설정"><Settings size={17}/></button>
        </div>
        <div className="side-label">메뉴</div>
        <button className="nav-item selected"><Radio size={18}/> 음성 라운지</button>
        <button className="nav-item"><Users size={18}/> 친구 <span className="nav-count">0</span></button>
        <div className="side-label room-label">음성 채널 <button className="tiny-plus" title="방 만들기"><Plus size={15}/></button></div>
        {ROOMS.map(r => <button key={r.id} className={`channel ${activeRoom?.id === r.id ? "active" : ""}`} onClick={() => joinRoom(r)}><span className={`channel-dot ${r.color}`}/><span>{r.name}</span><small>{r.people}</small></button>)}
        <div className="sidebar-bottom"><ShieldCheck size={15}/> PARAVOICE 베타 0.1</div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div><div className="eyebrow">VOICE LOUNGE</div><h1>음성 라운지</h1></div>
          <div className="top-actions"><button className="search-btn"><Search size={17}/><span>방 검색</span></button><button className="create-btn"><Plus size={17}/> 방 만들기</button></div>
        </header>

        {activeRoom ? (
          <section className="room-view">
            <div className="room-banner">
              <div className="room-icon"><Headphones size={28}/></div>
              <div className="room-title"><span className="eyebrow">{activeRoom.game}</span><h2>{activeRoom.name}</h2><p>{status}</p></div>
              <span className={`connection-pill ${connected ? "good" : ""}`}><i/> {connected ? "연결됨" : "연결 중"}</span>
            </div>
            {error && <div className="error-box">{error}</div>}
            <div className="section-heading"><div><h3>참가자</h3><p>같은 방에 입장한 사람들과 바로 대화할 수 있어요.</p></div><span className="member-count">{members.length + 1}명</span></div>
            <div className="member-grid">
              <div className="member-card speaking"><div className="member-avatar self">나</div><b>{nickname}</b><small>내 기기</small><span className="voice-bars"><i/><i/><i/><i/></span></div>
              {members.map(m => <div className="member-card" key={m.id}><div className="member-avatar">{(m.nickname || "?").slice(0,1)}</div><b>{m.nickname}</b><small>참가자</small></div>)}
              {!members.length && <div className="empty-members">다른 사람이 입장하면 여기에 표시됩니다.</div>}
            </div>
            <div className="control-dock">
              <div className="control-info"><span className="live-dot"/> 음성방 참여 중 <small>· {activeRoom.name}</small></div>
              <div className="controls">
                <button className={`control ${micOn ? "" : "off"}`} onClick={toggleMic}><span>{micOn ? <Mic/> : <MicOff/>}</span><small>{micOn ? "마이크 켜짐" : "마이크 꺼짐"}</small></button>
                <button className={`control ${noiseOn ? "enabled" : ""}`} onClick={toggleNoise}><span><Waves/></span><small>노이즈 억제 {noiseOn ? "켜짐" : "꺼짐"}</small></button>
                <button className="leave-btn" onClick={leaveRoom}><LogOut size={17}/> 나가기</button>
              </div>
            </div>
          </section>
        ) : (
          <>
            <section className="welcome">
              <div className="welcome-content"><div className="welcome-tag"><span className="live-dot"/> YOUR VOICE, YOUR ROOM</div><h2>게임은 계속,<br/><em>대화는 더 편하게.</em></h2><p>원하는 음성방에 입장하고 친구들과 바로 이야기하세요.</p><button className="welcome-button" onClick={() => joinRoom(ROOMS[0])}><Headphones size={18}/> 자유 수다방 입장</button></div>
              <div className="orb orb-one"/><div className="orb orb-two"/><div className="sound-wave"><span/><span/><span/><span/><span/><span/><span/></div>
            </section>
            <div className="section-heading"><div><h3>지금 열려 있는 방</h3><p>원하는 방을 선택하면 음성 채널에 바로 입장합니다.</p></div><button className="filter-btn">전체 보기</button></div>
            <div className="room-grid">
              {ROOMS.map(r => <button key={r.id} className="room-card" onClick={() => joinRoom(r)}>
                <div className={`room-card-icon ${r.color}`}><Headphones size={22}/></div>
                <div className="room-card-main"><b>{r.name}</b><small>{r.game}</small></div>
                <div className="room-card-bottom"><span><Users size={14}/> {r.people}/{r.max}</span><span className={r.live ? "live-label" : "quiet-label"}>{r.live ? "● 음성 활동 중" : "대기 중"}</span></div>
              </button>)}
            </div>
            <div className="notice"><Volume2 size={17}/><span><b>PARAVOICE 베타</b> — 현재 기본 음성방과 브라우저 마이크 기능을 구현하는 초기 버전입니다.</span></div>
          </>
        )}
      </main>
      {showName && <div className="modal-backdrop"><form className="name-modal" onSubmit={e => {e.preventDefault(); saveName(e.target.nickname.value);}}><div className="brand-mark"><AudioLines size={22}/></div><h2>PARAVOICE에 오신 것을 환영해요</h2><p>음성방에서 사용할 닉네임을 입력하세요.</p><input name="nickname" defaultValue={nickname === "게이머" ? "" : nickname} maxLength="20" placeholder="닉네임" autoFocus/><button className="create-btn full">시작하기</button></form></div>}
    </div>
  );
}
