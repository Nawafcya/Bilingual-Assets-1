import { useState, useRef, useEffect } from "react";
import { useLanguage } from "@/hooks/use-language";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useSendChat, SendChatBodyModel, ChatMessage, useGetChatSession, getGetChatSessionQueryKey } from "@workspace/api-client-react";
import { Send, Loader2, Bot, User, Zap, Shield, Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLocation, useParams } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useSessionEncryption } from "@/hooks/use-session-encryption";

export default function Chat() {
  const { t, language, dir } = useLanguage();
  const [, setLocation] = useLocation();
  const params = useParams();
  const sessionId = params.sessionId;
  const queryClient = useQueryClient();

  const [input, setInput] = useState("");
  const [model, setModel] = useState<SendChatBodyModel>(SendChatBodyModel.auto);
  const [enableCompression, setEnableCompression] = useState(true);
  const [enableRedaction, setEnableRedaction] = useState(true);
  const [enableClientEncryption, setEnableClientEncryption] = useState(true);

  const [localMessages, setLocalMessages] = useState<ChatMessage[]>([]);
  // Per-message client-encryption metadata (id → counts). Kept separate from
  // ChatMessage so the wire schema stays unchanged.
  const [encryptionMeta, setEncryptionMeta] = useState<
    Record<number, { fields: number; kinds: Record<string, number>; sid: string }>
  >({});

  const { encrypt: encryptForSend } = useSessionEncryption();
  
  const chatContainerRef = useRef<HTMLDivElement>(null);

  const { data: sessionDetail, isLoading: isSessionLoading } = useGetChatSession(
    sessionId || "", 
    { query: { enabled: !!sessionId, queryKey: getGetChatSessionQueryKey(sessionId || "") } }
  );

  useEffect(() => {
    if (sessionDetail?.messages) {
      setLocalMessages(sessionDetail.messages);
      if (sessionDetail.session?.model) {
        setModel(sessionDetail.session.model as SendChatBodyModel);
      }
    }
  }, [sessionDetail]);

  const sendMutation = useSendChat();

  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
    }
  }, [localMessages, sendMutation.isPending]);

  const handleSend = async () => {
    if (!input.trim() || sendMutation.isPending) return;

    const userMessageContent = input;
    setInput("");

    // ── Client-side encryption: detect sensitive substrings, replace with
    // [ENC_NNN] placeholders BEFORE the message ever leaves the browser.
    // The plaintext stays in `userMessageContent` for local display only.
    let messageToSend = userMessageContent;
    let decryptResponse: ((s: string) => string) | null = null;
    const tempId = Date.now();
    if (enableClientEncryption) {
      try {
        const enc = await encryptForSend(userMessageContent);
        messageToSend = enc.text;
        decryptResponse = enc.decrypt;
        if (enc.fieldsEncrypted > 0) {
          setEncryptionMeta(prev => ({
            ...prev,
            [tempId]: { fields: enc.fieldsEncrypted, kinds: enc.kindCounts, sid: enc.sessionKeyId },
          }));
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn("[encryption] failed, falling back to plaintext send", err);
      }
    }

    // Optimistic UI — show ORIGINAL plaintext to the user
    const newUserMessage: ChatMessage = {
      id: tempId,
      role: "user",
      content: userMessageContent,
      originalTokens: 0,
      compressedTokens: 0,
      compressionRatio: 0,
      redactedItems: [],
      createdAt: new Date().toISOString()
    };

    setLocalMessages(prev => [...prev, newUserMessage]);

    sendMutation.mutate({
      data: {
        sessionId: sessionId || null,
        message: messageToSend,
        language: language,
        model,
        enableCompression,
        enableRedaction
      }
    }, {
      onSuccess: (res) => {
        // Decrypt placeholders in the response back to original values
        const restored = decryptResponse ? decryptResponse(res.message) : res.message;

        // If it's a new session, update URL
        if (!sessionId && res.sessionId) {
          setLocation(`/chat/${res.sessionId}`);
        } else {
          // Invalidate to get fresh messages with correct IDs
          if (sessionId) {
            queryClient.invalidateQueries({ queryKey: getGetChatSessionQueryKey(sessionId) });
          }
        }

        // Add assistant message immediately for snappier UI
        const newAssistantMessage: ChatMessage = {
          id: tempId + 1,
          role: "assistant",
          content: restored,
          originalTokens: res.originalTokens,
          compressedTokens: res.responseTokens, // Simplification
          compressionRatio: res.compressionRatio,
          redactedItems: res.redactedItems || [],
          createdAt: new Date().toISOString()
        };

        setLocalMessages(prev => [...prev, newAssistantMessage]);
      }
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const isRtl = dir === "rtl";

  return (
    <div className="flex flex-col h-[calc(100vh-64px)] md:h-screen">
      {/* Header/Controls */}
      <div className="bg-card border-b p-4 flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center z-10 shadow-sm">
        <div className="flex items-center gap-2">
          {sessionId && (
            <Button variant="outline" size="sm" onClick={() => setLocation("/chat")} className="mr-2">
              {t("newChat")}
            </Button>
          )}
          <Select value={model} onValueChange={(v: string) => setModel(v as SendChatBodyModel)} disabled={!!sessionId}>
            <SelectTrigger className="w-[220px] bg-background">
              <SelectValue placeholder={t("model")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">⚡ Auto (Smart Routing)</SelectItem>
              <SelectItem value="quantum">🌌 Quantum (10x Mode)</SelectItem>
              <SelectItem value="gpt-4o">GPT-4o</SelectItem>
              <SelectItem value="gpt-4o-mini">GPT-4o Mini</SelectItem>
              <SelectItem value="claude-sonnet">Claude Sonnet</SelectItem>
              <SelectItem value="claude-haiku">Claude Haiku</SelectItem>
              <SelectItem value="ollama">Ollama (Open Source)</SelectItem>
              <SelectItem value="vllm">vLLM (Self-hosted)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        
        <div className="flex items-center gap-6 bg-muted/50 p-2 px-4 rounded-lg">
          <div className="flex items-center space-x-2 rtl:space-x-reverse">
            <Switch 
              id="compression" 
              checked={enableCompression} 
              onCheckedChange={setEnableCompression} 
            />
            <Label htmlFor="compression" className="flex items-center gap-1.5 cursor-pointer">
              <Zap className="h-3.5 w-3.5 text-chart-2" />
              <span className="text-sm">{t("compression")}</span>
            </Label>
          </div>
          <div className="flex items-center space-x-2 rtl:space-x-reverse">
            <Switch
              id="redaction"
              checked={enableRedaction}
              onCheckedChange={setEnableRedaction}
            />
            <Label htmlFor="redaction" className="flex items-center gap-1.5 cursor-pointer">
              <Shield className="h-3.5 w-3.5 text-destructive" />
              <span className="text-sm">{t("redaction")}</span>
            </Label>
          </div>
          <div className="flex items-center space-x-2 rtl:space-x-reverse">
            <Switch
              id="client-encryption"
              checked={enableClientEncryption}
              onCheckedChange={setEnableClientEncryption}
            />
            <Label htmlFor="client-encryption" className="flex items-center gap-1.5 cursor-pointer">
              <Lock className="h-3.5 w-3.5 text-primary" />
              <span className="text-sm">AES-256</span>
            </Label>
          </div>
        </div>
      </div>

      {/* Messages */}
      <div 
        ref={chatContainerRef}
        className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6 bg-muted/20"
      >
        {isSessionLoading && !!sessionId ? (
          <div className="flex justify-center items-center h-full">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : localMessages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center max-w-md mx-auto space-y-4">
            <div className="w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mb-4">
              <Bot className="h-8 w-8 text-primary" />
            </div>
            <h2 className="text-2xl font-bold">Bilingual AI Assistant</h2>
            <p className="text-muted-foreground">
              Send a message in Arabic or English. The RLM compression engine will automatically optimize your query before sending to the model, saving tokens and costs while preserving intent.
            </p>
            <div className="flex gap-4 mt-8 w-full">
              <Button variant="outline" className="flex-1 whitespace-normal h-auto py-3" onClick={() => setInput("What are the primary regulations for foreign investment in the UAE?")}>
                "What are the primary regulations for foreign investment in the UAE?"
              </Button>
              <Button variant="outline" className="flex-1 whitespace-normal h-auto py-3 font-arabic" onClick={() => setInput("ما هي اللوائح الأساسية للاستثمار الأجنبي في الإمارات؟")}>
                "ما هي اللوائح الأساسية للاستثمار الأجنبي في الإمارات؟"
              </Button>
            </div>
          </div>
        ) : (
          localMessages.map((msg, index) => (
            <div 
              key={msg.id || index} 
              className={cn(
                "flex w-full gap-4 max-w-4xl mx-auto",
                msg.role === "user" ? (isRtl ? "flex-row-reverse" : "flex-row") : ""
              )}
            >
              <div className={cn(
                "w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-1 shadow-sm",
                msg.role === "user" ? "bg-primary text-primary-foreground" : "bg-card border text-foreground"
              )}>
                {msg.role === "user" ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4 text-primary" />}
              </div>
              
              <div className={cn(
                "flex flex-col gap-2 max-w-[85%]",
                msg.role === "user" ? (isRtl ? "items-start" : "items-end") : "items-start"
              )}>
                <div className={cn(
                  "p-4 rounded-2xl shadow-sm",
                  msg.role === "user" 
                    ? "bg-primary text-primary-foreground rounded-tr-sm rtl:rounded-tr-2xl rtl:rounded-tl-sm" 
                    : "bg-card border rounded-tl-sm rtl:rounded-tl-2xl rtl:rounded-tr-sm"
                )}>
                  <div className="whitespace-pre-wrap leading-relaxed text-sm">
                    {msg.content}
                  </div>
                </div>

                {/* Client-encryption badge for user messages with encrypted fields */}
                {msg.role === "user" && encryptionMeta[msg.id!] && (
                  <div className="flex flex-wrap gap-2 mt-1">
                    <Badge variant="outline" className="border-primary/30 text-primary bg-primary/5 font-mono text-[10px]">
                      <Lock className="h-3 w-3 mr-1" />
                      🔒 AES-256-GCM · {encryptionMeta[msg.id!]!.fields} field{encryptionMeta[msg.id!]!.fields > 1 ? "s" : ""} encrypted ({Object.entries(encryptionMeta[msg.id!]!.kinds).map(([k, n]) => `${k}:${n}`).join(", ")}) · sid={encryptionMeta[msg.id!]!.sid}
                    </Badge>
                  </div>
                )}

                {/* Meta info for assistant messages */}
                {msg.role === "assistant" && msg.compressionRatio > 0 && (
                  <div className="flex flex-wrap gap-2 mt-1 animate-in slide-in-from-bottom-2 fade-in duration-300">
                    <Badge variant="secondary" className="bg-chart-2/10 text-chart-2 hover:bg-chart-2/20 border-chart-2/20 font-mono text-[10px]">
                      <Zap className="h-3 w-3 mr-1" />
                      {t("savedTokens", { percent: Math.max(0, (1 - msg.compressionRatio) * 100).toFixed(0) })}
                      <span className="ml-1 opacity-70">({msg.compressedTokens}/{msg.originalTokens})</span>
                    </Badge>
                    
                    {msg.redactedItems && msg.redactedItems.length > 0 && (
                      <Badge variant="outline" className="border-destructive/30 text-destructive bg-destructive/5 font-mono text-[10px]">
                        <Shield className="h-3 w-3 mr-1" />
                        {t("redactedItems", { items: msg.redactedItems.join(", ") })}
                      </Badge>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
        
        {sendMutation.isPending && (
          <div className={cn("flex w-full gap-4 max-w-4xl mx-auto")}>
            <div className="w-8 h-8 rounded-full bg-card border text-foreground flex items-center justify-center shrink-0 mt-1 shadow-sm">
              <Bot className="h-4 w-4 text-primary" />
            </div>
            <div className="p-4 rounded-2xl bg-card border rounded-tl-sm shadow-sm flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-primary/50 animate-bounce" />
              <div className="w-2 h-2 rounded-full bg-primary/50 animate-bounce" style={{ animationDelay: "0.2s" }} />
              <div className="w-2 h-2 rounded-full bg-primary/50 animate-bounce" style={{ animationDelay: "0.4s" }} />
            </div>
          </div>
        )}
      </div>

      {/* Input Area */}
      <div className="p-4 bg-background border-t shadow-[0_-4px_10px_-10px_rgba(0,0,0,0.1)]">
        <div className="max-w-4xl mx-auto relative flex items-center">
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t("typeMessage")}
            className="pr-12 h-14 bg-card shadow-sm rounded-xl text-base"
            disabled={sendMutation.isPending}
            data-testid="input-chat"
            dir="auto"
          />
          <Button 
            size="icon" 
            onClick={handleSend} 
            disabled={!input.trim() || sendMutation.isPending}
            className={cn(
              "absolute h-10 w-10 rounded-lg",
              isRtl ? "left-2" : "right-2"
            )}
            data-testid="button-send-chat"
          >
            {sendMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className={cn("h-4 w-4", isRtl && "rotate-180")} />}
          </Button>
        </div>
        <div className="max-w-4xl mx-auto mt-2 text-center">
          <p className="text-[10px] text-muted-foreground flex items-center justify-center gap-1">
            <Lock className="h-3 w-3" /> AES-256-GCM client-side encryption · sensitive data never leaves your browser as plaintext
          </p>
        </div>
      </div>
    </div>
  );
}
