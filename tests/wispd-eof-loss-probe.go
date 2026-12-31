// Diagnostic only: copied into the actual pinned APKC-Web wispd Go module by
// CI. No fake relay implementation, external origin, or production code edits.
package main

import (
    "bytes"
    "encoding/binary"
    "net"
    "net/http"
    "net/http/httptest"
    "strings"
    "testing"
    "time"

    "github.com/gorilla/websocket"
)

// A delayed writer is a legal scheduling interleaving in the real relay.
// Drive the production reader through ordinary TCP EOF before letting the
// writer run; the old reader synchronously discards its admitted packet.
func TestAuroraWispdOrderlyEOFDiagnostic(t *testing.T) {
    wsReady := make(chan *websocket.Conn, 1)
    server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter,r *http.Request){
        up := websocket.Upgrader{}
        ws,err := up.Upgrade(w,r,nil)
        if err != nil { t.Error(err);return }
        wsReady <- ws
    }))
    defer server.Close()
    client,_,err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL,"http"),nil)
    if err != nil { t.Fatal(err) }
    defer client.Close()
    ws := <-wsReady
    defer ws.Close()

    s := nuevoServidor(nil,64,8)
    c := &conexion{srv:s,ws:ws,done:make(chan struct{}),flujos:make(map[uint32]*flujo)}
    defer c.terminar()
    f := nuevoFlujo(1,tipoFlujoTCP)
    local,remote:=net.Pipe()
    defer local.Close()
    defer remote.Close()
    f.conn=local
    c.flujos[1]=f
    // This byte string stands in for the final opaque TCP/TLS record.
    // It is never parsed by the real relay.
    final:=bytes.Repeat([]byte{0x16,0x03,0x03,0x00,0x05},100)
    written:=make(chan error,1)
    go func(){
        _,err:=remote.Write(final)
        remote.Close()
        written<-err
    }()
    // Intentionally do not run escribirRed until after leerRed returns.
    // No concurrent mutation of production source or function internals.
    c.leerRed(f)
    if err:=<-written;err!=nil {t.Fatal(err)}
    if len(f.salida)!=0 {t.Fatalf("expected reproduced data loss; queue retained %d",len(f.salida))}
    if len(s.tokens)!=0 {t.Fatalf("token leak: %d",len(s.tokens))}
    client.SetReadDeadline(time.Now().Add(time.Second))
    kind,packet,err:=client.ReadMessage()
    if err!=nil {t.Fatal(err)}
    if kind!=websocket.BinaryMessage || len(packet)!=6 || packet[0]!=tipoClose || binary.LittleEndian.Uint32(packet[1:5])!=1 || packet[5]!=motivoCierreVoluntario {
        t.Fatalf("expected first packet CLOSE 02, observed %x",packet)
    }
    writerDone:=make(chan struct{})
    go func(){c.escribirRed(f);close(writerDone)}()
    select {case <-writerDone:case <-time.After(time.Second):t.Fatal("writer did not stop")}
    // Actual wire first packet is orderly CLOSE, not DATA: all admitted final
    // bytes were dropped before the writer had a scheduling opportunity.
    t.Logf("WISPD_EOF_DATA_LOSS_REPRODUCED bytesWritten=%d queuedAfterEOF=%d firstPacket=CLOSE/%02x remainingTokens=%d",len(final),len(f.salida),packet[5],len(s.tokens))
}
