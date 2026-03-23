/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useRef, useEffect, ChangeEvent } from 'react';
import { GoogleGenAI, Modality } from "@google/genai";
import { Upload, Play, Pause, Loader2, Sparkles, Wand2, Volume2, RotateCcw } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

// Initialize Gemini API
const genAI = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || '' });

// Helper to wrap raw PCM in a WAV header
function encodeWAV(samples: Int16Array, sampleRate: number) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeString = (view: DataView, offset: number, string: string) => {
    for (let i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  };

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, 'data');
  view.setUint32(40, samples.length * 2, true);

  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, samples[i], true);
  }

  return new Blob([view], { type: 'audio/wav' });
}

export default function App() {
  const [image, setImage] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [story, setStory] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isGeneratingAudio, setIsGeneratingAudio] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const handleImageUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setImage(reader.result as string);
        generateStory(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const generateStory = async (base64Image: string) => {
    setIsAnalyzing(true);
    setStory(null);
    setAudioUrl(null);
    
    try {
      const model = "gemini-3.1-pro-preview";
      const imageData = base64Image.split(',')[1];
      
      const prompt = `你是一个专门给5岁以下小朋友讲故事的绘本作家。请观察这张图片，然后写一段充满童趣、温柔且富有想象力的故事开头（大约3-5句话）。
      要求：
      1. 使用简单的中文词汇。
      2. 语气要像在和孩子说话一样亲切。
      3. 重点描述图片里的可爱细节。
      4. 直接输出故事内容，不要有任何开场白或解释。`;

      const result = await genAI.models.generateContent({
        model,
        contents: {
          parts: [
            { inlineData: { data: imageData, mimeType: "image/jpeg" } },
            { text: prompt }
          ]
        }
      });

      setStory(result.text || "哎呀，这张画里藏着一个神奇的秘密，让我们再试一次吧！");
    } catch (error) {
      console.error("Error generating story:", error);
      setStory("小精灵累了，正在休息呢。换一张画试试看？");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleReadAloud = async () => {
    if (!story) return;
    if (audioUrl) {
      if (isPlaying) {
        audioRef.current?.pause();
      } else {
        audioRef.current?.play();
      }
      return;
    }

    setIsGeneratingAudio(true);
    try {
      const response = await genAI.models.generateContent({
        model: "gemini-2.5-flash-preview-tts",
        contents: [{ parts: [{ text: `请用温柔、亲切、像讲故事的叔叔/阿姨一样的语气朗读这段话：${story}` }] }],
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' }, // Kore is expressive and works well for stories
            },
          },
        },
      });

      const part = response.candidates?.[0]?.content?.parts?.[0];
      const base64Audio = part?.inlineData?.data;
      const mimeType = part?.inlineData?.mimeType;

      if (base64Audio) {
        let url: string;
        
        // If it's raw PCM (often the case with Gemini TTS), wrap it in WAV
        if (mimeType === 'audio/pcm' || !mimeType || mimeType.includes('pcm')) {
          const binaryString = atob(base64Audio);
          const bytes = new Uint8Array(binaryString.length);
          for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
          }
          const pcmData = new Int16Array(bytes.buffer);
          const wavBlob = encodeWAV(pcmData, 24000);
          url = URL.createObjectURL(wavBlob);
        } else {
          // Otherwise try to use it as is
          url = `data:${mimeType};base64,${base64Audio}`;
        }

        setAudioUrl(url);
        
        if (audioRef.current) {
          const playAudio = () => {
            audioRef.current?.play().catch(e => console.error("Playback failed:", e));
            audioRef.current?.removeEventListener('canplaythrough', playAudio);
          };
          audioRef.current.addEventListener('canplaythrough', playAudio);
          audioRef.current.load();
        }
      }
    } catch (error) {
      console.error("Error generating speech:", error);
    } finally {
      setIsGeneratingAudio(false);
    }
  };

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      const onPlay = () => setIsPlaying(true);
      const onPause = () => setIsPlaying(false);
      const onEnded = () => setIsPlaying(false);
      const onError = () => {
        console.error("Audio element error:", audio.error);
        setIsPlaying(false);
      };

      audio.addEventListener('play', onPlay);
      audio.addEventListener('pause', onPause);
      audio.addEventListener('ended', onEnded);
      audio.addEventListener('error', onError);

      return () => {
        audio.removeEventListener('play', onPlay);
        audio.removeEventListener('pause', onPause);
        audio.removeEventListener('ended', onEnded);
        audio.removeEventListener('error', onError);
      };
    }
  }, [audioUrl]);

  return (
    <div className="min-h-screen bg-[#FFF9F0] text-[#5D4037] font-sans selection:bg-[#FFD54F]/50">
      {/* Playful Background Elements */}
      <div className="fixed inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-10 left-10 w-32 h-32 bg-[#FFD54F] rounded-full opacity-20 blur-2xl" />
        <div className="absolute bottom-20 right-10 w-48 h-48 bg-[#FF7043] rounded-full opacity-10 blur-3xl" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full h-full border-[40px] border-[#FFD54F]/5 rounded-full" />
      </div>

      <main className="relative z-10 max-w-3xl mx-auto px-6 py-12">
        <header className="mb-12 text-center">
          <motion.div
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: "spring", stiffness: 100 }}
          >
            <h1 className="text-5xl md:text-6xl font-cartoon text-[#FF7043] drop-shadow-sm mb-4">
              奇幻绘本馆
            </h1>
            <p className="text-lg font-medium text-[#8D6E63] opacity-80">
              把你的画变成好听的故事吧！
            </p>
          </motion.div>
        </header>

        <section className="space-y-10">
          {/* Upload Area */}
          <motion.div 
            layout
            className="cartoon-card overflow-hidden"
          >
            <div className={`
              relative aspect-[4/3] flex items-center justify-center transition-all duration-500
              ${!image ? 'bg-[#FFFDE7] cursor-pointer' : ''}
            `}>
              {image ? (
                <img 
                  src={image} 
                  alt="宝贝的画" 
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <label className="absolute inset-0 flex flex-col items-center justify-center cursor-pointer group">
                  <div className="w-20 h-20 bg-[#FFD54F] rounded-full flex items-center justify-center mb-6 group-hover:scale-110 transition-transform shadow-lg">
                    <Upload className="w-10 h-10 text-white" />
                  </div>
                  <span className="text-xl font-cartoon text-[#8D6E63]">点这里，上传一张漂亮的画</span>
                  <input type="file" className="hidden" onChange={handleImageUpload} accept="image/*" />
                </label>
              )}
              
              {image && (
                <button 
                  onClick={() => { setImage(null); setStory(null); setAudioUrl(null); }}
                  className="absolute top-6 right-6 p-3 bg-white/90 text-[#FF7043] rounded-full shadow-xl hover:bg-white transition-all active:scale-90"
                >
                  <RotateCcw className="w-6 h-6" />
                </button>
              )}
            </div>
          </motion.div>

          {/* Story Content */}
          <AnimatePresence mode="wait">
            {isAnalyzing && (
              <motion.div 
                key="loading"
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                className="flex flex-col items-center justify-center py-10 space-y-6"
              >
                <div className="relative">
                  <Loader2 className="w-12 h-12 animate-spin text-[#FF7043]" />
                  <Wand2 className="absolute -top-4 -right-4 w-8 h-8 text-[#FFD54F] animate-bounce" />
                </div>
                <p className="text-xl font-cartoon text-[#8D6E63] animate-pulse">
                  魔法正在发生，故事快要出来啦...
                </p>
              </motion.div>
            )}

            {story && !isAnalyzing && (
              <motion.div
                key="story"
                initial={{ opacity: 0, y: 30 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-10"
              >
                <div className="cartoon-card p-10 relative bg-white/80 backdrop-blur-sm">
                  <Sparkles className="absolute -top-6 -left-6 w-12 h-12 text-[#FFD54F]" />
                  <p className="text-2xl md:text-3xl leading-[1.8] text-[#5D4037] font-medium">
                    {story}
                  </p>
                </div>

                <div className="flex justify-center">
                  <button
                    onClick={handleReadAloud}
                    disabled={isGeneratingAudio}
                    className="cartoon-button group flex items-center gap-4 px-10 py-5 text-xl font-cartoon shadow-lg hover:shadow-xl"
                  >
                    {isGeneratingAudio ? (
                      <Loader2 className="w-6 h-6 animate-spin" />
                    ) : isPlaying ? (
                      <Pause className="w-6 h-6 fill-current" />
                    ) : (
                      <Play className="w-6 h-6 fill-current" />
                    )}
                    <span>{isGeneratingAudio ? '正在准备声音...' : isPlaying ? '暂停一下' : '听听故事'}</span>
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>
      </main>

      {/* Hidden Audio Element */}
      {audioUrl && (
        <audio ref={audioRef} src={audioUrl} className="hidden" />
      )}

      {/* Footer Decor */}
      <div className="fixed bottom-0 left-0 right-0 h-4 bg-[#FFD54F] opacity-30" />
    </div>
  );
}
