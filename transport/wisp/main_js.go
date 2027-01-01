//go:build js && wasm

package main

// One dedicated worker owns one request, WSS connection and TLS stream.
// The worker is terminated by its host on every outcome (including abort).
// TLS authentication is performed locally by Go using an embedded CA bundle,
// independently of the browser's authentication of the WSS relay.
import (
 "bufio"
 "bytes"
 "crypto/tls"
 "crypto/x509"
 _ "embed"
 "errors"
 "io"
 "net"
 "net/http"
 "net/url"
 "regexp"
 "strings"
 "syscall/js"
 "time"
)

//go:embed ca-bundle.pem
var rootsPEM []byte

const maxBody = 8 << 20
const maxWire = maxBody + (256 << 10)
const maxPost = 64 << 10
var urlEncodedForm = regexp.MustCompile(`^(?:[a-zA-Z0-9*_.+&=\-]|%[a-fA-F0-9]{2})*$`)
var numericLabel = regexp.MustCompile(`^(?:[0-9]+|0x[0-9a-f]+)$`)
var validDNS = regexp.MustCompile(`^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$`)

type ConfigWISP struct {
 Relay string
 host string
 mode string
 hosts []string
}
func validHost(h string) bool {
 h = strings.ToLower(h)
 if len(h)>253 || !validDNS.MatchString(h) || net.ParseIP(h)!=nil || numericLabel.MatchString(h[strings.LastIndex(h,".")+1:]) {return false}
 for _,suffix:=range []string{".localhost",".local",".internal",".home",".lan",".arpa",".test",".invalid",".example",".onion",".alt"}{if strings.HasSuffix(h,suffix){return false}}
 return true
}
func (c ConfigWISP) Validar() error {
 u, err := url.Parse(c.Relay)
 if err != nil || u.Scheme!="wss" || u.Host=="" || u.User!=nil || u.RawQuery!="" || u.ForceQuery || u.Fragment!="" || u.EscapedPath()!="/wisp-general/" || !validHost(c.host) {
  return errors.New("WISP configuration rejected")
 }
 if c.mode!="exact" && c.mode!="public" || len(c.hosts)>16 || (c.mode=="exact" && len(c.hosts)==0) {return errors.New("WISP host mode rejected")}
 for _,host:=range c.hosts{if !validHost(host){return errors.New("WISP host list rejected")}}
 return c.ValidarDestino(c.host,443)
}
func (c ConfigWISP) ValidarDestino(host string, port uint16) error {
 if !strings.EqualFold(c.host,host) || port!=443 || !validHost(host) { return errors.New("WISP target rejected") }
 if c.mode=="exact" {
  for _,allowed:=range c.hosts{if strings.EqualFold(host,allowed){return nil}}
  return errors.New("WISP target not admitted")
 }
 if c.mode!="public"{return errors.New("WISP host mode rejected")}
 return nil
}

func retrieve(relay, raw, method string, body []byte, mode string, hosts []string, userAgent string, formOrigin string, trusted bool, contentType string, bodyPresent bool) (map[string]any,error) {
 u,err:=url.Parse(raw)
 if err!=nil || u.Scheme!="https" || u.User!=nil || (u.Port()!="" && u.Port()!="443") || !validHost(u.Hostname()) || len(raw)>8192 || u.Fragment!="" {
  return nil,errors.New("HTTPS target rejected")
 }
 if len(body)>maxPost || (!bodyPresent && len(body)>0) || ((method=="GET" || method=="HEAD") && bodyPresent){return nil,errors.New("HTTP body rejected")}
 if trusted {
  switch method {case "GET","HEAD","OPTIONS","POST","PUT","PATCH","DELETE":default:return nil,errors.New("WISP trusted method rejected")}
  if formOrigin!="" {return nil,errors.New("WISP trusted origin rejected")}
  if contentType!="" && (!bodyPresent || (contentType!="text/plain; charset=utf-8" && contentType!="application/json" && contentType!="application/x-www-form-urlencoded")){return nil,errors.New("WISP trusted content type rejected")}
 } else {
  if method!="GET" && method!="POST" && method!="HEAD" { return nil,errors.New("HTTP method unsupported") }
  if contentType!="" {return nil,errors.New("WISP content type rejected")}
  if method=="POST" {
   if !bodyPresent || formOrigin!="https://"+strings.ToLower(u.Hostname()) || !urlEncodedForm.Match(body) {return nil,errors.New("WISP form origin or body rejected")}
  } else if formOrigin!="" || bodyPresent {return nil,errors.New("WISP form origin rejected")}
 }
 if userAgent!="aurora" && userAgent!="firefox-compatible"{return nil,errors.New("WISP User-Agent profile rejected")}
 cfg:=ConfigWISP{Relay:relay,host:u.Hostname(),mode:mode,hosts:hosts}
 if err:=cfg.Validar();err!=nil{return nil,err}
 roots:=x509.NewCertPool()
 if !roots.AppendCertsFromPEM(rootsPEM){return nil,errors.New("target TLS roots unavailable")}
 transport,err:=AbrirWebSocketWISP(cfg)
 if err!=nil{return nil,errors.New("WSS relay connection failed")}
 client:=NuevoClienteWISP(transport)
 defer client.Cerrar()
 rawConn,err:=client.AbrirTCPAutorizado(cfg,u.Hostname(),443)
 if err!=nil{return nil,errors.New("WISP TCP stream refused")}
 defer rawConn.Close()
 rawConn.SetDeadline(time.Now().Add(20*time.Second))
 conn:=tls.Client(rawConn,&tls.Config{RootCAs:roots,ServerName:u.Hostname(),MinVersion:tls.VersionTLS12,NextProtos:[]string{"http/1.1"}})
 if err:=conn.Handshake();err!=nil{return nil,errors.New("HTTPS target certificate or handshake rejected")}
 defer conn.Close()
 req,err:=http.NewRequest(method,u.String(),bytes.NewReader(body))
 if err!=nil{return nil,errors.New("invalid HTTP request")}
 // No host cookies, Authorization, Referer, proxy credentials, or browser Origin
 // are forwarded. The operator's relay sees TCP destination, not HTTPS plaintext.
 switch userAgent {
 case "aurora": req.Header.Set("User-Agent","Aurora/0.3 (WISP experimental transport)")
 case "firefox-compatible": req.Header.Set("User-Agent","Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0 Aurora/0.3")
 default: return nil,errors.New("WISP User-Agent profile rejected")
 }
 req.Header.Set("Accept-Encoding","identity")
 req.Header.Set("Accept","*/*")
 if trusted && contentType!=""{req.Header.Set("Content-Type",contentType)} else if !trusted && method=="POST"{req.Header.Set("Content-Type","application/x-www-form-urlencoded");req.Header.Set("Origin",formOrigin)}
 req.Close=true
 if err:=req.Write(conn);err!=nil{return nil,errors.New("HTTP write failed")}
 reader:=bufio.NewReader(io.LimitReader(conn,maxWire))
 resp,err:=http.ReadResponse(reader,req)
 if err!=nil{return nil,errors.New("HTTP response rejected")}
 defer resp.Body.Close()
 if resp.StatusCode<200||resp.StatusCode>599{return nil,errors.New("unsupported HTTP interim response")}
 if e:=resp.Header.Get("Content-Encoding");e!=""&&!strings.EqualFold(e,"identity"){return nil,errors.New("unsupported HTTP content encoding")}
 if method!="HEAD" && resp.ContentLength>maxBody{return nil,errors.New("HTTP response exceeds limit")}
 payload,err:=io.ReadAll(io.LimitReader(resp.Body,maxBody+1))
 if err!=nil{return nil,errors.New("HTTP response incomplete")}
 if len(payload)>maxBody{return nil,errors.New("HTTP response exceeds limit")}
 // Preserve representation/status metadata, but never persist relay or target
 // authentication material, and never relay Set-Cookie into the host origin.
 headers:=map[string]any{}
 for name,values:=range resp.Header{
  key:=strings.ToLower(name)
  if key=="set-cookie"||key=="set-cookie2"||key=="proxy-authenticate" {continue}
  value:=strings.Join(values,", ")
  headers[key]=value
 }
 array:=js.Global().Get("Uint8Array").New(len(payload))
 js.CopyBytesToJS(array,payload)
 return map[string]any{"status":resp.StatusCode,"statusText":http.StatusText(resp.StatusCode),"headers":headers,"body":array,"url":u.String()},nil
}

func main(){
 // This bridge is exposed in a private host worker only, never the guest.
 request:=js.FuncOf(func(_ js.Value,args []js.Value)any{
  if len(args)!=12 {return nil}
  relay,raw,method:=args[0].String(),args[1].String(),args[2].String()
  input,callback:=args[3],args[11]
  mode:=args[4].String()
  userAgent:=args[6].String()
  formOrigin:=args[7].String()
  if args[8].Type()!=js.TypeBoolean || args[10].Type()!=js.TypeBoolean {callback.Invoke("WISP request kind rejected",js.Null());return nil}
  trusted:=args[8].Bool();contentType:=args[9].String();bodyPresent:=args[10].Bool()
  list:=args[5]
  if !js.Global().Get("Array").Call("isArray",list).Bool() || list.Length()>16 {callback.Invoke("WISP host list rejected",js.Null());return nil}
  hosts:=make([]string,list.Length())
  for i:=range hosts{if list.Index(i).Type()!=js.TypeString{callback.Invoke("WISP host list rejected",js.Null());return nil};hosts[i]=list.Index(i).String()}
  length:=input.Get("length").Int()
  if length<0||length>maxPost{callback.Invoke("HTTP body rejected",js.Null());return nil}
  body:=make([]byte,length)
  js.CopyBytesToGo(body,input)
  go func(){
   defer func(){if recover()!=nil{callback.Invoke("WISP request failed",js.Null())}}()
   result,err:=retrieve(relay,raw,method,body,mode,hosts,userAgent,formOrigin,trusted,contentType,bodyPresent)
   if err!=nil{callback.Invoke(err.Error(),js.Null());return}
   callback.Invoke(js.Null(),js.ValueOf(result))
  }()
  return nil
 })
 js.Global().Set("auroraWispVersion",5)
 js.Global().Set("auroraWispRequest",request)
 select{}
}
