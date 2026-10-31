# Simulador local de menú

Ejemplo didáctico independiente: selecciona **5 → 2** en dos pasos y pasa
a un cuestionario ficticio sobre colores. Solo imprime texto y crea objetos
en memoria. No genera audio, TwiML ni llamadas; no importa código del bot,
lee secretos, conecta servicios o solicita datos bancarios.

Desde la raíz del proyecto:

```sh
node scripts/ivr-menu-simulator/demo.mjs
node --test scripts/ivr-menu-simulator/menu.test.mjs
```

Este ejemplo **no modifica ni valida el flujo bancario existente**. No reproduce
sus pausas, escucha, reintentos ni cuestionario; tampoco debe conectarse a ellos.
Las pruebas verifican exclusivamente el modelo local.
