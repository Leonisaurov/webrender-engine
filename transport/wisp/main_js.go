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
var validDNS = regexp.MustCompile(`^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$`)

type ConfigWISP struct {
 Relay string
 host string
}
func validHost(h string) bool {
 h = strings.ToLower(h)
 return len(h) <= 253 && validDNS.MatchString(h) && net.ParseIP(h)==nil &&
 !strings.HasSuffix(h,".localhost") && !strings.HasSuffix(h,".local") && !strings.HasSuffix(h,".internal") &&
 !strings.HasSuffix(h,".home") && !strings.HasSuffix(h,".lan") && !strings.HasSuffix(h,".arpa")
}
func (c ConfigWISP) Validar() error {
 u, err := url.Parse(c.Relay)
 if err != nil || u.Scheme!="wss" || u.Host=="" || u.User!=nil || u.RawQuery!="" || u.ForceQuery || u.Fragment!="" || u.EscapedPath()!="/wisp-general/" || !validHost(c.host) {
  return errors.New("WISP configuration rejected")
 }
 return nil
}
func (c ConfigWISP) ValidarDestino(host string, port uint16) error {
 if !strings.EqualFold(c.host,host) || port!=443 || !validHost(host) { return errors.New("WISP target rejected") }
 return nil
}

func retrieve(relay, raw, method string, body []byte) (map[string]any,error) {
 u,err:=url.Parse(raw)
 if err!=nil || u.Scheme!="https" || u.User!=nil || (u.Port()!="" && u.Port()!="443") || !validHost(u.Hostname()) || len(raw)>8192 || u.Fragment!="" {
  return nil,errors.New("HTTPS target rejected")
 }
 if method!="GET" && method!="POST" && method!="HEAD" { return nil,errors.New("HTTP method unsupported") }
 if len(body)>maxPost || (method!="POST" && len(body)>0) {return nil,errors.New("HTTP body rejected")}
 cfg:=ConfigWISP{Relay:relay,host:u.Hostname()}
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
 req.Header.Set("User-Agent","Aurora/0.3 (WISP experimental transport)")
 req.Header.Set("Accept-Encoding","identity")
 req.Header.Set("Accept","*/*")
 if method=="POST"{req.Header.Set("Content-Type","application/x-www-form-urlencoded")}
 req.Close=true
 if err:=req.Write(conn);err!=nil{return nil,errors.New("HTTP write failed")}
 reader:=bufio.NewReader(io.LimitReader(conn,maxWire))
 resp,err:=http.ReadResponse(reader,req)
 if err!=nil{return nil,errors.New("HTTP response rejected")}
 defer resp.Body.Close()
 if resp.StatusCode<200||resp.StatusCode>599{return nil,errors.New("unsupported HTTP interim response")}
 if e:=resp.Header.Get("Content-Encoding");e!=""&&!strings.EqualFold(e,"identity"){return nil,errors.New("unsupported HTTP content encoding")}
 if resp.ContentLength>maxBody{return nil,errors.New("HTTP response exceeds limit")}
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
  if len(args)!=5 {return nil}
  relay,raw,method:=args[0].String(),args[1].String(),args[2].String()
  input,callback:=args[3],args[4]
  length:=input.Get("length").Int()
  if length<0||length>maxPost{callback.Invoke("HTTP body rejected",js.Null());return nil}
  body:=make([]byte,length)
  js.CopyBytesToGo(body,input)
  go func(){
   defer func(){if recover()!=nil{callback.Invoke("WISP request failed",js.Null())}}()
   result,err:=retrieve(relay,raw,method,body)
   if err!=nil{callback.Invoke(err.Error(),js.Null());return}
   callback.Invoke(js.Null(),js.ValueOf(result))
  }()
  return nil
 })
 js.Global().Set("auroraWispRequest",request)
 select{}
}
