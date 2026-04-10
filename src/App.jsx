import { useState, useEffect, useRef, useCallback } from 'react';
import { Play, Square, Volume2, Mic, AlertCircle, Sparkles, Music, RotateCcw } from 'lucide-react';

const apiKey = "";

async function fetchWithRetry(url, options, retries = 3) {
  let delay = 500;
  for (let i = 0; i < retries; i++) {
    try {
      const response = await fetch(url, options);

      if (response.ok) {
        return await response.json();
      }

      if (response.status === 429) {
        if (i === retries - 1) {
          throw { status: 429, message: "Quota exceeded" };
        }
      } else if (i === retries - 1) {
        throw { status: response.status, message: "HTTP Error" };
      }

      await new Promise(res => setTimeout(res, delay));
      delay *= 2;
    } catch (e) {
      if (i === retries - 1) throw e;
      await new Promise(res => setTimeout(res, delay));
      delay *= 2;
    }
  }
}

function base64ToUint8Array(base64) {
  const binaryString = window.atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);
  return bytes;
}

function pcmToWav(pcmData, sampleRate) {
  const numChannels = 1;
  const bitsPerSample = 16;
  const dataLength = pcmData.byteLength || pcmData.length;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);
  const writeString = (offset, string) => {
    for (let i = 0; i < string.length; i++) view.setUint8(offset + i, string.charCodeAt(i));
  };
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * (bitsPerSample / 8), true);
  view.setUint16(32, numChannels * (bitsPerSample / 8), true);
  view.setUint16(34, bitsPerSample, true);
  writeString(36, 'data');
  view.setUint32(40, dataLength, true);
  new Uint8Array(buffer, 44).set(new Uint8Array(pcmData instanceof ArrayBuffer ? pcmData : pcmData.buffer));
  return new Blob([buffer], { type: 'audio/wav' });
}

function SkeletonResult() {
  return (
    <div className="animate-pulse space-y-6">
      <div className="text-center bg-rose-50 rounded-[2rem] p-8 border-4 border-white shadow-sm">
        <div className="h-16 bg-rose-100 rounded-2xl w-48 mx-auto mb-3" />
        <div className="h-6 bg-rose-100 rounded-xl w-32 mx-auto mb-2" />
        <div className="h-5 bg-rose-100 rounded-xl w-24 mx-auto mb-6" />
        <div className="h-14 bg-rose-200 rounded-full w-52 mx-auto" />
      </div>
      <div className="bg-amber-50 rounded-3xl p-6 border-2 border-amber-100">
        <div className="h-4 bg-amber-100 rounded w-3/4 mb-2" />
        <div className="h-4 bg-amber-100 rounded w-1/2" />
      </div>
    </div>
  );
}

export default function App() {
  const [inputText, setInputText] = useState('감사합니다');
  const [errorMsg, setErrorMsg] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isTtsLoading, setIsTtsLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [audioUrl, setAudioUrl] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);

  const [isRecording, setIsRecording] = useState(false);
  const [userAudioUrl, setUserAudioUrl] = useState(null);
  const [recordingTime, setRecordingTime] = useState(0);

  const audioRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const recordingTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
      if (userAudioUrl) URL.revokeObjectURL(userAudioUrl);
    };
  }, [audioUrl, userAudioUrl]);

  useEffect(() => {
    if (isRecording) {
      setRecordingTime(0);
      recordingTimerRef.current = setInterval(() => setRecordingTime(t => t + 1), 1000);
    } else {
      clearInterval(recordingTimerRef.current);
    }
    return () => clearInterval(recordingTimerRef.current);
  }, [isRecording]);

  const handleGenerate = useCallback(async () => {
    if (!inputText.trim()) return;
    setErrorMsg('');
    setIsPlaying(false);
    setResult(null);
    setUserAudioUrl(null);
    setIsAnalyzing(true);
    setIsTtsLoading(true);
    if (audioUrl) { URL.revokeObjectURL(audioUrl); setAudioUrl(null); }

    const textUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent?key=${apiKey}`;
    const textOptions = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `以下の韓国語を解析してね！: ${inputText}` }] }],
        systemInstruction: {
          parts: [{
            text: "あなたは明るくて親しみやすい韓国語講師「コーチちゃん」です。JSONで返して：1.romaja(ローマ字のみ。連音化を考慮したもの)、2.meaning(日本語訳)、3.explanation(発音のコツやニュアンスを、初心者にも分かりやすくタメ口でフレンドリーに解説。カタカナを使ってもOKだよ！)"
          }]
        },
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: {
            type: "OBJECT",
            properties: {
              romaja: { type: "STRING" },
              meaning: { type: "STRING" },
              explanation: { type: "STRING" }
            },
            required: ["romaja", "meaning", "explanation"]
          }
        }
      })
    };

    const ttsUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${apiKey}`;
    const ttsOptions = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: inputText }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } } }
        }
      })
    };

    const getErrorMessage = (error, type) => {
      if (error.status === 429) {
        return "リクエストが多すぎるみたい！1分くらい待ってからもう一度試してみてね。\n（もしずっと続くなら、今日の制限にかかったのかも。その場合はまた明日遊ぼう！）";
      }
      return `${type}に失敗しちゃった…もう一回やってみて！`;
    };

    const fetchText = fetchWithRetry(textUrl, textOptions)
      .then(data => {
        const content = JSON.parse(data.candidates[0].content.parts[0].text);
        setResult({ word: inputText, ...content });
      })
      .catch((e) => setErrorMsg(getErrorMessage(e, "解析")))
      .finally(() => setIsAnalyzing(false));

    const fetchAudio = fetchWithRetry(ttsUrl, ttsOptions)
      .then(data => {
        const inlineData = data.candidates[0].content.parts[0].inlineData;
        const pcmData = base64ToUint8Array(inlineData.data);
        const wavBlob = pcmToWav(pcmData, 24000);
        setAudioUrl(URL.createObjectURL(wavBlob));
      })
      .catch((e) => {
        if (!errorMsg) setErrorMsg(getErrorMessage(e, "音声の準備"));
      })
      .finally(() => setIsTtsLoading(false));

    await Promise.allSettled([fetchText, fetchAudio]);
  }, [inputText, audioUrl, errorMsg]);

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];
      mediaRecorder.ondataavailable = (e) => audioChunksRef.current.push(e.data);
      mediaRecorder.onstop = () => {
        const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        setUserAudioUrl(URL.createObjectURL(audioBlob));
        stream.getTracks().forEach(track => track.stop());
      };
      mediaRecorder.start();
      setIsRecording(true);
    } catch {
      setErrorMsg("マイクが使えないみたい！設定をチェックしてみてね。");
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  };

  const isLoadingAnything = isAnalyzing && !result;

  return (
    <div className="min-h-screen bg-[#FFF4F4] flex flex-col items-center justify-start p-2 sm:p-4 font-sans text-gray-800">
      <div className="max-w-xl w-full bg-white rounded-[2.5rem] shadow-2xl overflow-hidden flex flex-col my-4 border-4 border-white">

        <div className="bg-gradient-to-br from-rose-400 to-orange-400 p-6 md:p-8 text-white relative">
          <div className="absolute top-4 right-4 animate-bounce">
            <Sparkles className="text-yellow-200" size={32} />
          </div>
          <h1 className="text-2xl md:text-3xl font-black mb-6 drop-shadow-sm flex items-center gap-2">
            <span>🐥</span> ネイティブ発音コーチちゃん
          </h1>
          <div className="relative">
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleGenerate()}
              placeholder="韓国語を入れてね！"
              className="w-full bg-white text-gray-800 text-xl md:text-2xl p-4 pr-16 rounded-2xl focus:outline-none shadow-inner font-bold placeholder-rose-200"
            />
            <button
              onClick={handleGenerate}
              disabled={(isAnalyzing || isTtsLoading) || !inputText.trim()}
              className="absolute right-2 top-2 bottom-2 px-4 bg-rose-500 text-white rounded-xl font-black hover:bg-rose-600 active:scale-95 disabled:opacity-50 transition-all flex items-center justify-center min-w-[60px]"
            >
              {isAnalyzing ? <Sparkles className="animate-spin text-yellow-200" size={24} /> : "Go!"}
            </button>
          </div>
        </div>

        <div className="p-5 md:p-8 space-y-6">
          {errorMsg && (
            <div className="flex items-start gap-2 text-rose-500 bg-rose-50 p-3 rounded-xl font-bold text-sm border border-rose-100">
              <AlertCircle size={18} className="shrink-0 mt-0.5" />
              <span style={{ whiteSpace: 'pre-line' }}>{errorMsg}</span>
            </div>
          )}

          {isLoadingAnything && <SkeletonResult />}

          {result && (
            <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
              <div className="text-center bg-rose-50 rounded-[2rem] p-8 border-4 border-white shadow-sm">
                <h2 className="text-6xl font-black text-gray-800 mb-2 break-all">{result.word}</h2>
                <p className="text-2xl text-rose-400 font-black tracking-widest mb-1">{result.romaja}</p>
                <p className="text-lg text-gray-500 font-bold mb-6">「{result.meaning}」</p>

                <button
                  onClick={() => { if (audioRef.current) audioRef.current.play(); setIsPlaying(true); }}
                  disabled={!audioUrl}
                  className={`flex items-center justify-center gap-2 mx-auto px-8 py-4 rounded-full font-black text-lg shadow-lg transition-all ${
                    isPlaying ? 'bg-rose-100 text-rose-600' : 'bg-rose-500 text-white hover:scale-105 active:scale-95'
                  } ${!audioUrl ? 'opacity-60' : ''}`}
                >
                  {isTtsLoading ? (
                    <><Sparkles className="animate-spin text-yellow-300" size={20} /><span>音声を魔法で作成中...</span></>
                  ) : isPlaying ? (
                    <><Volume2 className="animate-pulse" /><span>再生中…</span></>
                  ) : (
                    <><Play fill="currentColor" size={20} /><span>お手本を聴く！</span></>
                  )}
                </button>
                <audio ref={audioRef} src={audioUrl} onEnded={() => setIsPlaying(false)} className="hidden" />
              </div>

              <div className="bg-amber-50 rounded-3xl p-6 border-2 border-amber-100 relative">
                <div className="absolute -top-3 left-6 bg-amber-400 text-white text-xs font-black px-3 py-1 rounded-full shadow-sm">
                  COACH'S ADVICE
                </div>
                <p className="text-gray-700 font-bold leading-relaxed whitespace-pre-wrap">{result.explanation}</p>
              </div>

              <div className="bg-white rounded-[2rem] p-6 border-4 border-teal-50 text-center shadow-sm space-y-5">
                <h3 className="font-black text-teal-600 text-xl flex items-center justify-center gap-2">
                  <Mic size={24} /> 発音してみよう！
                </h3>

                <div className="flex flex-col items-center gap-4">
                  <button
                    onClick={isRecording ? stopRecording : startRecording}
                    className={`w-24 h-24 rounded-full flex items-center justify-center shadow-xl transition-all ${
                      isRecording ? 'bg-red-500 animate-pulse border-4 border-red-200' : 'bg-teal-100 text-teal-600 hover:bg-teal-200 active:scale-90'
                    }`}
                  >
                    {isRecording ? <Square fill="white" size={32} /> : <Mic size={40} />}
                  </button>
                  <p className="text-sm font-bold text-gray-400 h-5">
                    {isRecording ? (
                      <span className="text-red-500">🔴 録音中… {recordingTime}秒</span>
                    ) : "ボタンを押して発音してみて！"}
                  </p>
                </div>

                {userAudioUrl && (
                  <div className="space-y-3 pt-2 animate-in fade-in duration-300">
                    <p className="text-xs font-black text-teal-400">自分の録音を聴き直そう 👇</p>
                    <audio controls src={userAudioUrl} className="w-full h-10 rounded-full bg-white shadow-sm" />
                    <button
                      onClick={() => setUserAudioUrl(null)}
                      className="flex items-center gap-2 mx-auto text-teal-600 font-black text-sm hover:text-teal-700 transition-colors"
                    >
                      <RotateCcw size={16} /> もう一回録音する
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {!result && !isLoadingAnything && (
            <div className="text-center py-12 opacity-30 flex flex-col items-center gap-4">
              <Music size={64} className="text-rose-300" />
              <p className="font-black text-rose-400">韓国語の勉強をはじめよう！✨</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
