package main

import (
	"errors"
	"os"
	"sync"
	"testing"
	"time"
)

func TestWISPCloseTrasCierreRemotoLiberaCola(t *testing.T) {
	for _, motivo := range []byte{motivoCierreVoluntario, motivoCierreGenerico} {
		relay, extremo := nuevoRelayPrueba(t, 8, false, nil)
		cliente := NuevoClienteWISP(extremo)
		conn, e := cliente.abrirTCPCrudo("cola.test", 80)
		if e != nil {
			t.Fatal(e)
		}
		f := conn.(*flujoWISP)
		relay.enviar(paqueteData(f.id, []byte("pendiente")))
		relay.enviar(paqueteClose(f.id, motivo))
		select {
		case <-f.cerrada:
		case <-time.After(time.Second):
			t.Fatal("no llegó cierre")
		}
		if cliente.topeGlobal.enUso() != 9 {
			t.Fatalf("se perdió el presupuesto antes del Close: %d", cliente.topeGlobal.enUso())
		}
		if e = conn.Close(); e != nil {
			t.Fatal(e)
		}
		if n := cliente.topeGlobal.enUso(); n != 0 {
			t.Fatalf("Close tras cierre remoto retuvo %d bytes", n)
		}
		if e = conn.Close(); e != nil {
			t.Fatal(e)
		}
		if n := cliente.topeGlobal.enUso(); n != 0 {
			t.Fatalf("Close repetido: %d", n)
		}
		cliente.Cerrar()
	}
}

func TestWISPWriteConPlazoYaVencidoYCredito(t *testing.T) {
	relay, extremo := nuevoRelayPrueba(t, 8, true, nil)
	cliente := NuevoClienteWISP(extremo)
	defer cliente.Cerrar()
	conn, e := cliente.abrirTCPCrudo("plazo.test", 80)
	if e != nil {
		t.Fatal(e)
	}
	defer conn.Close()
	conn.SetWriteDeadline(time.Now().Add(-time.Second))
	n, e := conn.Write([]byte("x"))
	if n != 0 || !errors.Is(e, os.ErrDeadlineExceeded) {
		t.Fatalf("Write vencido = %d,%v", n, e)
	}
	conn.SetWriteDeadline(time.Time{})
	if n, e = conn.Write([]byte("y")); n != 1 || e != nil {
		t.Fatalf("Write tras limpiar = %d,%v", n, e)
	}
	b := make([]byte, 1)
	conn.SetReadDeadline(time.Now().Add(time.Second))
	if n, e = conn.Read(b); n != 1 || e != nil || string(b) != "y" {
		t.Fatalf("eco: %d,%v,%q", n, e, b)
	}
	if relay.datosRecibidos() != 1 {
		t.Fatalf("DATA vencido fue enviado: %d", relay.datosRecibidos())
	}
}

type transporteWISPConPausa struct {
	TransporteWISP
	entro   chan struct{}
	liberar chan struct{}
	unaVez  sync.Once
}

func (t *transporteWISPConPausa) Enviar(b []byte) error {
	if len(b) > 0 && b[0] == tipoWISPData {
		t.unaVez.Do(func() { close(t.entro); <-t.liberar })
	}
	return t.TransporteWISP.Enviar(b)
}

func TestWISPDeadlineNoEsperaMutexDeOtroFlujo(t *testing.T) {
	_, extremo := nuevoRelayPrueba(t, 1, true, nil)
	transport := &transporteWISPConPausa{TransporteWISP: extremo, entro: make(chan struct{}), liberar: make(chan struct{})}
	cliente := NuevoClienteWISP(transport)
	defer cliente.Cerrar()
	a, e := cliente.abrirTCPCrudo("a.test", 80)
	if e != nil {
		t.Fatal(e)
	}
	b, e := cliente.abrirTCPCrudo("b.test", 80)
	if e != nil {
		t.Fatal(e)
	}
	var liberar sync.Once
	defer liberar.Do(func() { close(transport.liberar) })
	aFin := make(chan error, 1)
	go func() { _, e := a.Write([]byte("a")); aFin <- e }()
	select {
	case <-transport.entro:
	case <-time.After(time.Second):
		t.Fatal("otro flujo no empezó")
	}
	bFin := make(chan error, 1)
	go func() { _, e := b.Write([]byte("b")); bFin <- e }()
	time.Sleep(20 * time.Millisecond)
	b.SetWriteDeadline(time.Now().Add(40 * time.Millisecond))
	select {
	case e := <-bFin:
		if !errors.Is(e, os.ErrDeadlineExceeded) {
			t.Fatalf("deadline: %v", e)
		}
	case <-time.After(500 * time.Millisecond):
		t.Fatal("escritura pendiente detrás de otro flujo ignoró deadline")
	}
	liberar.Do(func() { close(transport.liberar) })
	select {
	case e := <-aFin:
		if e != nil {
			t.Fatal(e)
		}
	case <-time.After(time.Second):
		t.Fatal("el otro flujo no terminó")
	}
	b.SetWriteDeadline(time.Time{})
	if n, e := b.Write([]byte("c")); n != 1 || e != nil {
		t.Fatalf("crédito perdido tras timeout: %d,%v", n, e)
	}
}

func TestWISPReadConPlazoVencidoNoConsumeCola(t *testing.T) {
	relay, extremo := nuevoRelayPrueba(t, 8, false, nil)
	cliente := NuevoClienteWISP(extremo)
	defer cliente.Cerrar()
	conn, e := cliente.abrirTCPCrudo("lectura.test", 80)
	if e != nil {
		t.Fatal(e)
	}
	defer conn.Close()
	relay.enviar(paqueteData(conn.(*flujoWISP).id, []byte("a")))
	hasta := time.Now().Add(time.Second)
	for cliente.topeGlobal.enUso() == 0 && time.Now().Before(hasta) {
		time.Sleep(time.Millisecond)
	}
	if cliente.topeGlobal.enUso() != 1 {
		t.Fatal("fixture no llegó")
	}
	conn.SetReadDeadline(time.Now().Add(-time.Second))
	b := make([]byte, 1)
	if n, e := conn.Read(b); n != 0 || !errors.Is(e, os.ErrDeadlineExceeded) {
		t.Fatalf("Read vencido = %d,%v", n, e)
	}
	conn.SetReadDeadline(time.Now().Add(time.Second))
	if n, e := conn.Read(b); n != 1 || e != nil || string(b) != "a" {
		t.Fatalf("Read tras limpiar = %d,%v,%q", n, e, b)
	}
}

// Aurora does not have APKC's persisted enable flag. Instead a valid
// exact/public host and WSS relay are required on every authorized open.
// A destination-only validation would admit this invalid relay.
type transporteAuroraCuentaConnect struct {
	TransporteWISP
	conexiones int
}
func (t *transporteAuroraCuentaConnect) Enviar(b []byte) error {
	if len(b) > 0 && b[0] == tipoWISPConnect { t.conexiones++ }
	return t.TransporteWISP.Enviar(b)
}
func TestWISPAutorizadoRechazaConfigAntesDeConnect(t *testing.T) {
	_, extremo := nuevoRelayPrueba(t, 8, false, nil)
	tr := &transporteAuroraCuentaConnect{TransporteWISP:extremo}
	c := NuevoClienteWISP(tr)
	defer c.Cerrar()
	cfg := ConfigWISP{Relay:"ws://localhost:9443/wisp-general/",host:"origin-aurora.example.net",mode:"exact",hosts:[]string{"origin-aurora.example.net"}}
	if cfg.ValidarDestino(cfg.host,443) != nil { t.Fatal("fixture target must be admitted by destination gate") }
	if conn,err:=c.AbrirTCPAutorizado(cfg,cfg.host,443); err==nil { if conn!=nil {_=conn.Close()};t.Fatal("invalid relay admitted") }
	if tr.conexiones!=0 { t.Fatal("CONNECT sent despite invalid relay configuration") }
}

func TestWISPCloseNoEsperaEnvioDeOtroFlujo(t *testing.T) {
	relay, extremo := nuevoRelayPrueba(t, 1, true, nil)
	transport := &transporteWISPConPausa{TransporteWISP: extremo, entro: make(chan struct{}), liberar: make(chan struct{})}
	cliente := NuevoClienteWISP(transport)
	defer cliente.Cerrar()
	a, e := cliente.abrirTCPCrudo("a.test", 80)
	if e != nil {
		t.Fatal(e)
	}
	b, e := cliente.abrirTCPCrudo("b.test", 80)
	if e != nil {
		t.Fatal(e)
	}
	var liberar sync.Once
	defer liberar.Do(func() { close(transport.liberar) })
	aFin := make(chan error, 1)
	go func() { _, e := a.Write([]byte("a")); aFin <- e }()
	select {
	case <-transport.entro:
	case <-time.After(time.Second):
		t.Fatal("otro flujo no empezó")
	}
	bFin := make(chan error, 1)
	go func() { bFin <- b.Close() }()
	select {
	case e := <-bFin:
		if e != nil {
			t.Fatal(e)
		}
	case <-time.After(500 * time.Millisecond):
		t.Fatal("Close quedó detrás de otro flujo")
	}
	liberar.Do(func() { close(transport.liberar) })
	select {
	case e := <-aFin:
		if e != nil {
			t.Fatal(e)
		}
	case <-time.After(time.Second):
		t.Fatal("el otro flujo no terminó")
	}
	if motivo := esperarCierre(t, relay, b.(*flujoWISP).id); motivo != motivoCierreVoluntario {
		t.Fatalf("cierre=%x", motivo)
	}
}

func TestWISPControlSaturadoCierraSesion(t *testing.T) {
	_, extremo := nuevoRelayPrueba(t, 1, false, nil)
	transport := &transporteWISPConPausa{TransporteWISP: extremo, entro: make(chan struct{}), liberar: make(chan struct{})}
	cliente := NuevoClienteWISP(transport)
	defer cliente.Cerrar()
	a, e := cliente.abrirTCPCrudo("a.test", 80)
	if e != nil {
		t.Fatal(e)
	}
	var liberar sync.Once
	defer liberar.Do(func() { close(transport.liberar) })
	aFin := make(chan error, 1)
	go func() { _, e := a.Write([]byte("a")); aFin <- e }()
	select {
	case <-transport.entro:
	case <-time.After(time.Second):
		t.Fatal("otro flujo no empezó")
	}
	for i := 0; i < 10; i++ {
		cliente.avisarSinBloquear(paqueteClose(uint32(i+100), motivoCierreGenerico))
	}
	if cliente.Err() == nil {
		t.Fatal("CLOSE perdido sin terminar la sesión")
	}
	liberar.Do(func() { close(transport.liberar) })
	select {
	case <-aFin:
	case <-time.After(time.Second):
		t.Fatal("envío bloqueado no terminó")
	}
}
