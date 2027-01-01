//go:build js && wasm

package main

import (
	"errors"
	"net"
	"os"
	"syscall/js"
	"testing"
	"time"
)

func TestWISPTransporteConservaOrdenDeFallos(t *testing.T) {
	tr := &transporteWebSocket{cerrada: make(chan struct{}), aviso: make(chan struct{}, 1)}
	fallo := &errorFlujoWISP{flujo: 1, err: ErrColaDesbordada}
	tr.encolar([]byte("antes"))
	tr.entregarFallo(fallo)
	tr.encolar([]byte("despues"))
	b, e := tr.Recibir()
	if string(b) != "antes" || e != nil {
		t.Fatalf("primer mensaje=%q, %v", b, e)
	}
	b, e = tr.Recibir()
	if b != nil || !errors.Is(e, ErrColaDesbordada) {
		t.Fatalf("se alteró el orden del fallo: %q, %v", b, e)
	}
	b, e = tr.Recibir()
	if string(b) != "despues" || e != nil {
		t.Fatalf("último mensaje=%q, %v", b, e)
	}
}

func TestWISPTransporteAcotaColaPendiente(t *testing.T) {
	tr := &transporteWebSocket{cerrada: make(chan struct{}), aviso: make(chan struct{}, 1)}
	bloque := make([]byte, 16<<20)
	tr.encolar(bloque)
	select { case <-tr.cerrada: t.Fatal("first 16 MiB queue allocation must be admitted"); default: }
	tr.encolar([]byte{1})
	select {
	case <-tr.cerrada:
		if !errors.Is(tr.error(), ErrColaDesbordada) {
			t.Fatalf("cierre inesperado: %v", tr.error())
		}
	default:
		t.Fatal("Aurora queue accepted more than 16 MiB")
	}
}

func TestWISPTransporteAcotaMetadatosDeEventos(t *testing.T) {
	tr := &transporteWebSocket{cerrada: make(chan struct{}), aviso: make(chan struct{}, 1)}
	for i := 0; i < 4096; i++ { tr.encolar([]byte{1}) }
	select { case <-tr.cerrada: t.Fatal("first 4096 events must fit"); default: }
	tr.encolar([]byte{1})
	select {
	case <-tr.cerrada:
		if !errors.Is(tr.error(),ErrColaDesbordada) { t.Fatal(tr.error()) }
	default:
		t.Fatal("metadata event quota not enforced")
	}
}

func TestWISPTransporteRetiraEventosAlCerrar(t *testing.T) {
	global := js.Global()
	original := global.Get("WebSocket")
	ws := global.Get("Object").New()
	cerrar := js.FuncOf(func(js.Value, []js.Value) any { return nil })
	defer cerrar.Release()
	ws.Set("close", cerrar)
	fabrica := js.FuncOf(func(js.Value, []js.Value) any {
		go func() { time.Sleep(time.Millisecond); ws.Get("onopen").Invoke() }()
		return ws
	})
	global.Set("WebSocket", fabrica)
	defer func() { global.Set("WebSocket", original); fabrica.Release() }()
	cfg := ConfigWISP{Relay:"wss://localhost:9443/wisp-general/",host:"origin-aurora.example.net",mode:"exact",hosts:[]string{"origin-aurora.example.net"}}
	tr, e := AbrirWebSocketWISP(cfg)
	if e != nil {
		t.Fatal(e)
	}
	if e = tr.Cerrar(); e != nil {
		t.Fatal(e)
	}
	for _, nombre := range []string{"onopen", "onmessage", "onclose", "onerror"} {
		if !ws.Get(nombre).IsNull() {
			t.Fatalf("evento todavía conectado: %s", nombre)
		}
	}
}

func TestWISPTransporteDeadlineDinamicoDuranteDrenaje(t *testing.T) {
	for _, caso := range []string{"acortar", "extender", "cerrar"} {
		t.Run(caso, func(t *testing.T) {
			ws := js.Global().Get("Object").New()
			ws.Set("readyState", 1)
			pendiente := 0
			entro := make(chan struct{}, 1)
			getter := js.FuncOf(func(js.Value, []js.Value) any {
				if pendiente > 0 {
					select {
					case entro <- struct{}{}:
					default:
					}
				}
				return pendiente
			})
			datos := 0
			envio := js.FuncOf(func(_ js.Value, args []js.Value) any {
				if args[0].Index(0).Int() == int(tipoWISPData) {
					datos++
				}
				return nil
			})
			cierre := js.FuncOf(func(js.Value, []js.Value) any { return nil })
			defer getter.Release()
			defer envio.Release()
			defer cierre.Release()
			js.Global().Get("Object").Call("defineProperty", ws, "bufferedAmount", map[string]any{"get": getter})
			ws.Set("send", envio)
			ws.Set("close", cierre)
			tr := &transporteWebSocket{ws: ws, cerrada: make(chan struct{}), aviso: make(chan struct{}, 1)}
			c := NuevoClienteWISP(tr)
			defer c.Cerrar()
			tr.encolar(paqueteContinue(0, 1))
			f, e := c.abrirTCPCrudo("fixture.test", 80)
			if e != nil {
				t.Fatal(e)
			}
			defer f.Close()
			pendiente = umbralBufferWISP + 1
			if caso == "extender" {
				f.SetWriteDeadline(time.Now().Add(100 * time.Millisecond))
			}
			type resultado struct {
				n   int
				err error
			}
			fin := make(chan resultado, 1)
			go func() { n, e := f.Write([]byte("x")); fin <- resultado{n, e} }()
			select {
			case <-entro:
			case <-time.After(time.Second):
				t.Fatal("Write no entró al drenaje")
			}
			switch caso {
			case "acortar":
				f.SetWriteDeadline(time.Now().Add(30 * time.Millisecond))
			case "extender":
				f.SetWriteDeadline(time.Now().Add(time.Second))
				time.Sleep(150 * time.Millisecond)
				pendiente = 0
			case "cerrar":
				f.Close()
			}
			select {
			case r := <-fin:
				switch caso {
				case "acortar":
					if r.n != 0 || !errors.Is(r.err, os.ErrDeadlineExceeded) {
						t.Fatalf("plazo acortado: %+v", r)
					}
				case "extender":
					if r.n != 1 || r.err != nil || datos != 1 {
						t.Fatalf("plazo extendido: %+v, DATA=%d", r, datos)
					}
				case "cerrar":
					if r.n != 0 || !errors.Is(r.err, net.ErrClosed) || datos != 0 {
						t.Fatalf("cierre: %+v, DATA=%d", r, datos)
					}
				}
			case <-time.After(500 * time.Millisecond):
				pendiente = 0
				<-fin
				t.Fatal("Write ignoró el cambio durante bufferedAmount")
			}
			if caso == "acortar" {
				if datos != 0 {
					t.Fatal("se emitió DATA vencido")
				}
				pendiente = 0
				f.SetWriteDeadline(time.Time{})
				if n, e := f.Write([]byte("y")); n != 1 || e != nil || datos != 1 {
					t.Fatalf("crédito no recuperado: %d,%v, DATA=%d", n, e, datos)
				}
			}
		})
	}
}
