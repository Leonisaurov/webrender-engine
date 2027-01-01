package main

import (
	"errors"
	"testing"
)

func TestWISPColaNoLiberaAsignacionHastaConsumirBloque(t *testing.T) {
	global := nuevoTopeBytes(1024)
	a, b := nuevaColaBytes(1024, global), nuevaColaBytes(1024, global)
	if err := a.poner(make([]byte, 1024)); err != nil {
		t.Fatal(err)
	}
	if n, err := a.leer(make([]byte, 1023)); n != 1023 || err != nil {
		t.Fatalf("Read=%d %v", n, err)
	}
	// El array de 1024 B permanece vivo aunque quede un solo byte sin leer.
	if err := b.poner(make([]byte, 1023)); !errors.Is(err, ErrColaDesbordada) {
		t.Fatalf("presupuesto subcontabilizado: %v", err)
	}
	if n, err := a.leer(make([]byte, 1)); n != 1 || err != nil {
		t.Fatalf("Read final=%d %v", n, err)
	}
	if err := b.poner(make([]byte, 1024)); err != nil {
		t.Fatalf("presupuesto no recuperado: %v", err)
	}
	b.soltar()
	if global.enUso() != 0 {
		t.Fatal("quedaron bytes pendientes")
	}
}

func TestWISPColaAcotaMetadatosDeTramasMinimas(t *testing.T) {
	global := nuevoTopeBytes(1 << 20)
	a := nuevaColaBytes(1<<20, global)
	for i := 0; i < 4096; i++ {
		if e := a.poner([]byte{1}); e != nil {
			t.Fatalf("paquete %d: %v", i, e)
		}
	}
	if err := a.poner([]byte{1}); !errors.Is(err, ErrColaDesbordada) {
		t.Fatalf("sin tope de metadatos: %v", err)
	}
	a.soltar()
	if err := a.poner([]byte{2}); err != nil {
		t.Fatal(err)
	}
}

