//go:build js && wasm

package main

// Transporte WISP sobre el WebSocket del navegador.
//
// `syscall/js` da la API del WebSocket, que ya hace el handshake HTTP y la
// negociación de frames; este fichero solo convierte los mensajes binarios en
// `[]byte` y los entrega al cliente. Los paquetes WISP viajan como mensajes
// binarios completos y el navegador conserva sus límites, así que el
// decodificador ve exactamente lo que envió el relay.
//
// El WebSocket se abre con `binaryType = "arraybuffer"`: sin eso, el navegador
// entrega `Blob` y habría que leerlo con `FileReader`, que es asíncrono de otra
// forma y complica el bucle de lectura.

import (
	"errors"
	"fmt"
	"net"
	"sync"
	"syscall/js"
	"time"
)

// plazoAperturaWISP acota la espera del evento `open`.
const plazoAperturaWISP = 30 * time.Second

// umbralBufferWISP es el máximo de bytes que se dejan encolados en el propio
// WebSocket (`bufferedAmount`) antes de esperar a que drenen. `ws.send` nunca
// falla por tamaño: el navegador acepta el mensaje y lo guarda en memoria, así
// que sin esta espera un Write grande crece el heap de la pestaña sin que nadie
// lo acote. 1 MiB son 64 mensajes del tamaño máximo de DATA.
const umbralBufferWISP = 1 << 20

// Las tramas del navegador esperan antes de entrar a las colas de cada flujo.
// Acotar tanto carga como número de mensajes también limita sus metadatos.
const (
	topeColaTransporteWISP    = 16 << 20 // Aurora keeps its stricter aggregate receive budget.
	topeEventosTransporteWISP = 4096
)

type eventoTransporteWISP struct {
	mensaje []byte
	err     error
}

type transporteWebSocket struct {
	ws          js.Value
	manejadores []js.Func

	envioMu sync.Mutex

	colaMu    sync.Mutex
	cola      []eventoTransporteWISP
	bytesCola int

	mu      sync.Mutex
	err     error
	cerrada chan struct{}
	aviso   chan struct{}
	unaVez  sync.Once
}

// AbrirWebSocketWISP abre el relay de una configuración ya validada (opt-in
// incluido) y espera el evento `open`. Exige `ConfigWISP.Validar`, igual que
// `ConectarWISP`, para que no exista una vía que se salte el interruptor.
// Bloquea la gorutina que lo llama, pero no el bucle de eventos: el runtime de
// Go devuelve el control a JavaScript mientras espera, y los `js.Func` pueden
// correr.
func AbrirWebSocketWISP(cfg ConfigWISP) (TransporteWISP, error) {
	if err := cfg.Validar(); err != nil {
		return nil, err
	}
	direccion := cfg.Relay
	ws, err := abrirWebSocketJS(direccion)
	if err != nil {
		return nil, err
	}
	t := &transporteWebSocket{
		ws:      ws,
		cerrada: make(chan struct{}),
		aviso:   make(chan struct{}, 1),
	}
	abierto := make(chan error, 1)

	onAbrir := js.FuncOf(func(js.Value, []js.Value) any {
		select {
		case abierto <- nil:
		default:
		}
		return nil
	})
	onError := js.FuncOf(func(js.Value, []js.Value) any {
		err := errors.New("wisp: error del WebSocket del relay")
		select {
		case abierto <- err:
		default:
		}
		t.cerrarCon(err)
		return nil
	})
	onMensaje := js.FuncOf(func(_ js.Value, args []js.Value) any {
		if len(args) == 0 {
			return nil
		}
		datos := args[0].Get("data")
		if datos.Type() != js.TypeObject || datos.Get("byteLength").Type() != js.TypeNumber {
			t.cerrarCon(errors.New("wisp: mensaje WebSocket no binario"))
			return nil
		}
		// El tamaño se mira sobre el ArrayBuffer, antes de crear el Uint8Array:
		// una trama de N bytes no puede costar N bytes para ser rechazada.
		largo := datos.Get("byteLength").Float()
		if largo > topeMensajeWISP {
			err := fmt.Errorf("%w: trama de %.0f bytes", ErrColaDesbordada, largo)
			cabecera := t.cabeceraDe(datos)
			if flujo, ok := flujoDeTramaGrandeWISP(cabecera); ok {
				t.entregarFallo(&errorFlujoWISP{flujo: flujo, err: err})
			} else {
				t.cerrarCon(err)
			}
			return nil
		}
		arreglo := js.Global().Get("Uint8Array").New(datos)
		mensaje := make([]byte, arreglo.Get("length").Int())
		js.CopyBytesToGo(mensaje, arreglo)
		t.encolar(mensaje)
		return nil
	})
	onCerrar := js.FuncOf(func(js.Value, []js.Value) any {
		t.cerrarCon(errors.New("wisp: el WebSocket del relay se cerró"))
		return nil
	})

	t.manejadores = []js.Func{onAbrir, onMensaje, onCerrar, onError}
	ws.Set("binaryType", "arraybuffer")
	ws.Set("onopen", onAbrir)
	ws.Set("onmessage", onMensaje)
	ws.Set("onclose", onCerrar)
	ws.Set("onerror", onError)

	// cerrarCon retira los cuatro manejadores antes de liberar sus js.Func.
	// Release admite que el manejador actual todavía esté ejecutándose.
	select {
	case err := <-abierto:
		if err != nil {
			return nil, err
		}
		return t, nil
	case <-t.cerrada:
		return nil, t.error()
	case <-time.After(plazoAperturaWISP):
		err := errors.New("wisp: el WebSocket no abrió a tiempo")
		t.cerrarCon(err)
		return nil, err
	}
}

// abrirWebSocketJS construye el WebSocket del navegador y convierte en error la
// excepción de JavaScript. `new WebSocket(direccion)` lanza `SyntaxError` con una
// URL que el navegador no acepta; sin este `recover`, el pánico cruza el límite
// de `syscall/js` y mata la instancia wasm entera. La validación de `Validar`
// rechaza los casos conocidos (query, fragmento, credenciales), pero el
// `recover` es la red que impide que un caso nuevo tumbe la pestaña.
func abrirWebSocketJS(direccion string) (ws js.Value, err error) {
	defer func() {
		if r := recover(); r != nil {
			ws = js.Undefined()
			err = fmt.Errorf("wisp: el navegador rechazó la dirección del relay %q: %v", direccion, r)
		}
	}()
	return js.Global().Get("WebSocket").New(direccion), nil
}

func (t *transporteWebSocket) encolar(mensaje []byte) {
	if len(mensaje) == 0 {
		t.cerrarCon(errors.New("wisp: mensaje WebSocket vacío"))
		return
	}
	t.encolarEvento(eventoTransporteWISP{mensaje: mensaje})
}

func (t *transporteWebSocket) encolarEvento(evento eventoTransporteWISP) {
	t.colaMu.Lock()
	select {
	case <-t.cerrada:
		t.colaMu.Unlock()
		return
	default:
	}
	if len(t.cola) >= topeEventosTransporteWISP || len(evento.mensaje) > topeColaTransporteWISP-t.bytesCola {
		t.colaMu.Unlock()
		t.cerrarCon(fmt.Errorf("%w: cola de eventos WebSocket", ErrColaDesbordada))
		return
	}
	t.cola = append(t.cola, evento)
	t.bytesCola += len(evento.mensaje)
	t.colaMu.Unlock()
	select {
	case t.aviso <- struct{}{}:
	default:
	}
}

func (t *transporteWebSocket) Enviar(b []byte) error {
	_, err := t.enviarComprobado(b, func() error { return nil })
	return err
}

// enviarComprobado comprueba el cierre y los plazos incluso cuando un Write
// ya entró al transporte pero todavía está esperando bufferedAmount. Una
// vez llamado send no se presume que sea seguro devolver crédito.
func (t *transporteWebSocket) enviarComprobado(b []byte, comprobar func() error) (bool, error) {
	t.envioMu.Lock()
	defer t.envioMu.Unlock()
	estado := func() error {
		select {
		case <-t.cerrada:
			return t.error()
		default:
		}
		if t.ws.IsUndefined() || t.ws.IsNull() || t.ws.Get("readyState").Int() != 1 {
			return net.ErrClosed
		}
		return comprobar()
	}
	if err := t.esperarDrenaje(estado); err != nil {
		return true, err
	}
	arreglo := js.Global().Get("Uint8Array").New(len(b))
	js.CopyBytesToJS(arreglo, b)
	if err := estado(); err != nil {
		return true, err
	}
	return false, t.enviarSeguro(arreglo)
}

// cabeceraDe copia solo los primeros bytes del ArrayBuffer, para saber de qué
// flujo era una trama que se descarta sin convertirla entera.
func (t *transporteWebSocket) cabeceraDe(datos js.Value) []byte {
	largo := int(min(datos.Get("byteLength").Float(), 1024))
	arreglo := js.Global().Get("Uint8Array").New(datos.Call("slice", 0, largo))
	copia := make([]byte, largo)
	js.CopyBytesToGo(copia, arreglo)
	return copia
}

// entregarFallo pasa al bucle de lectura el error de un flujo concreto sin
// cerrar el WebSocket.
func (t *transporteWebSocket) entregarFallo(err error) {
	// Un fallo ocupa su posición cronológica; no puede adelantarse ni
	// perderse ante DATA o CLOSE de mensajes posteriores.
	t.encolarEvento(eventoTransporteWISP{err: err})
}

// esperarDrenaje espera a que `bufferedAmount` baje del umbral. En wasm,
// `time.Sleep` devuelve el control al bucle de eventos de JavaScript, que es
// quien vacía el búfer del socket; no es una espera activa.
func (t *transporteWebSocket) esperarDrenaje(comprobar func() error) error {
	pendiente := func() (int, bool) {
		valor := t.ws.Get("bufferedAmount")
		if valor.IsUndefined() || valor.IsNull() {
			return 0, false
		}
		return int(valor.Float()), true
	}
	return esperarDrenajeComprobadoWISP(pendiente, umbralBufferWISP, comprobar, time.Now, time.Sleep)
}

// enviarSeguro convierte en error la excepción de JavaScript que lanza `send`
// cuando el socket se cierra entre la comprobación de `readyState` y el envío.
func (t *transporteWebSocket) enviarSeguro(arreglo js.Value) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("wisp: el WebSocket rechazó el mensaje: %v", r)
		}
	}()
	t.ws.Call("send", arreglo)
	return nil
}

func (t *transporteWebSocket) Recibir() ([]byte, error) {
	for {
		t.colaMu.Lock()
		if len(t.cola) > 0 {
			evento := t.cola[0]
			t.cola[0] = eventoTransporteWISP{}
			t.cola = t.cola[1:]
			t.bytesCola -= len(evento.mensaje)
			if len(t.cola) == 0 {
				t.cola = nil
			}
			t.colaMu.Unlock()
			return evento.mensaje, evento.err
		}
		t.colaMu.Unlock()
		select {
		case <-t.aviso:
		case <-t.cerrada:
			// La última trama puede llegar entre el vistazo a la cola y
			// el cierre. El cierre no adelanta los eventos ya encolados.
			t.colaMu.Lock()
			pendientes := len(t.cola) > 0
			t.colaMu.Unlock()
			if !pendientes {
				return nil, t.error()
			}
		}
	}
}

func (t *transporteWebSocket) Cerrar() error {
	t.cerrarCon(net.ErrClosed)
	return nil
}

func (t *transporteWebSocket) cerrarCon(err error) {
	t.unaVez.Do(func() {
		t.mu.Lock()
		t.err = err
		t.mu.Unlock()
		t.colaMu.Lock()
		close(t.cerrada)
		t.colaMu.Unlock()
		if !t.ws.IsUndefined() && !t.ws.IsNull() {
			func() {
				defer func() { _ = recover() }()
				for _, nombre := range []string{"onopen", "onmessage", "onclose", "onerror"} {
					t.ws.Set(nombre, js.Null())
				}
				for _, m := range t.manejadores {
					m.Release()
				}
				t.manejadores = nil
				t.ws.Call("close")
			}()
		}
	})
}

func (t *transporteWebSocket) error() error {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.err != nil {
		return t.err
	}
	return net.ErrClosed
}
