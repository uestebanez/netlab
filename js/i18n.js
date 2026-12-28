/**
 * Language support: the current language, the UI strings in every language and the helpers
 * that overlay a translation file (or a Windows variant of the texts) on the Spanish level data.
 * It knows nothing about the DOM and can be imported from Node as well as from the browser.
 * @module i18n
 */

/**
 * Supported language code.
 * @typedef {'es'|'en'} Language
 */

const LANGUAGE_KEY = 'netlab.language.v1';
const DEFAULT_LANGUAGE = 'es';

/**
 * UI strings by language and key. "{name}" marks a parameter. Spanish is the reference:
 * a key missing in another language falls back to it.
 */
const STRINGS = {
  es: {
    'app.title': 'netlab - aprende enrutamiento IP',
    'app.loadError': 'No se pudo cargar el juego ({message}). Abre la página desde un servidor local: ejecuta "uv run serve.py" en la carpeta del proyecto y visita http://localhost:8000.',
    // The language button offers the other language, in that language.
    'language.code': 'EN',
    'language.switch': 'Switch to English',

    'stats.notice': 'Se cuentan las visitas y los retos empezados y superados, sin cookies. Lo que escribes en el terminal no se envía.',
    'stats.link': 'Más información (en inglés)',

    'topbar.levels': 'Niveles',
    'topbar.menu': 'Menú',
    'rotate.title': 'Gira el móvil',
    'rotate.text': 'En vertical cabe todo en una pantalla.',
    'rotate.dismiss': 'Seguir así',
    'topbar.map': 'Mapa',
    'topbar.story': 'Historia',
    'topbar.sound': 'Sonido',
    'pane.console': 'Terminal',
    'system.label': 'Sistema operativo',
    'pane.topology': 'Esquema de la red',
    'pane.tutor': 'Tutor',

    'unit.step': 'Paso',
    'unit.challenge': 'Reto',
    'location.title': '{unit} {position} de {total}: {title}',
    'location.lockedTip': 'Supera el {unit} {position} para desbloquearlo',
    'location.lockedLabel': '{unit} {position}: bloqueado',
    'location.dotLabel': '{unit} {position}: {title}',
    'tab.soon': 'Próximamente',
    'tab.lockedTip': 'Supera el {tab} para desbloquearlo',

    'console.banner': 'netlab - terminal de {host}. Escribe "help" para ver los comandos disponibles. Pulsa una dirección o una máquina del dibujo para escribir su IP.',
    'console.input': 'Terminal de comandos',

    'keypad.label': 'Palabras del comando',
    'keypad.back': 'Borrar última',
    'keypad.run': 'Ejecutar',

    'shell.help': [
      'Comandos disponibles en este laboratorio:',
      '  ip addr                                     muestra las interfaces y sus direcciones',
      '  ip addr add <ip>/<máscara> dev <interfaz>   pone una dirección a una interfaz',
      '  ip addr del <ip>/<máscara> dev <interfaz>   quita una dirección de una interfaz',
      '  ip route                                    muestra la tabla de rutas',
      '  ip route add <prefijo> via <gateway>        añade una ruta (opcional: dev <interfaz>)',
      '  ip route add <prefijo> dev <interfaz>       añade una ruta directa: la red está en tu cable',
      '  ip route del <prefijo>                      borra una ruta',
      '  ip route replace <prefijo> via <gateway>    añade una ruta o sustituye la existente',
      '  ip route get <ip>                           dice qué ruta usaría un paquete hacia esa IP',
      '  ip route get <ip> from <ip> iif <interfaz>  lo mismo, para un paquete de otra máquina que entra por ahí',
      '  ip route add blackhole <prefijo>            tira lo que vaya allí, sin avisar (también con del y replace)',
      '  ip route add prohibit <prefijo>             lo tira y avisa de que está prohibido (también unreachable)',
      '  ip route show table <tabla>                 muestra otra tabla de rutas',
      '  ip route add <prefijo> via <gateway> table <tabla>   añade una ruta a otra tabla (también con del y replace)',
      '  ip rule                                     muestra las reglas que eligen la tabla',
      '  ip rule add from <prefijo> table <tabla>    añade una regla (opcional: priority <número>)',
      '  ip rule del from <prefijo> table <tabla>    borra una regla (o por su número: ip rule del priority <número>)',
      '  ping [-c N] <ip>                            envia paquetes de prueba (eco ICMP)',
      '  traceroute <ip>                             muestra, salto a salto, por dónde va un paquete',
      '  sysctl net.ipv4.ip_forward                  dice si esta máquina reenvía paquetes de otras',
      '  sysctl -w net.ipv4.ip_forward=<0|1>         apaga o enciende ese reenvío',
      '  ssh <máquina|ip>                            entra en otra máquina',
      '  exit                                        vuelve a la máquina anterior',
      '  clear                                       limpia el terminal',
      '  help                                        muestra esta ayuda',
    ].join('\n'),

    // Windows mode: the banner and the output of its programs, worded as a Spanish Windows prints them.
    'win.banner': 'netlab - terminal de {host}, como administrador. Escribe "help" para ver los comandos disponibles. Pulsa una dirección o una máquina del dibujo para escribir su IP.',
    'win.help': [
      'Comandos disponibles en este laboratorio:',
      '  ipconfig                 muestra las interfaces y sus direcciones',
      '  ipconfig /all            añade la dirección física (MAC)',
      '  route print              muestra la tabla de rutas',
      '  route add <red> mask <máscara> <puerta>',
      '                           añade una ruta',
      '  route change <red> mask <máscara> <puerta>',
      '                           cambia la puerta de enlace de una ruta',
      '  route delete <red>       borra una ruta',
      '  ping [-n N] <ip>         envía paquetes de prueba (eco ICMP)',
      '  tracert [-d] [-h N] <ip> muestra los routers del camino',
      '  netsh interface ipv4 show interface <interfaz>',
      '                           dice, entre otras cosas, si reenvía paquetes',
      '  netsh interface ipv4 set interface <interfaz> forwarding=<enabled|disabled>',
      '                           enciende o apaga ese reenvío',
      '  netsh interface ipv4 set address <interfaz> static <ip> <máscara> [puerta]',
      '                           cambia la dirección de una interfaz por esta',
      '  netsh interface ipv4 add address <interfaz> <ip> <máscara>',
      '                           pone una dirección más',
      '  netsh interface ipv4 delete address <interfaz> <ip>',
      '                           quita una dirección',
      '  ssh <máquina|ip>         entra en otra máquina',
      '  exit                     vuelve a la máquina anterior',
      '  cls                      limpia el terminal',
      '  help                     muestra esta ayuda',
    ].join('\n'),
    'win.unknownCommand': '"{command}" no se reconoce como un comando interno o externo,\nprograma o archivo por lotes ejecutable.',
    'win.timeout': 'Tiempo de espera agotado para esta solicitud.',

    'win.ipconfig.title': 'Configuración IP de Windows',
    'win.ipconfig.adapter': 'Adaptador de Ethernet {name}:',
    'win.ipconfig.mac': '   Dirección física. . . . . . . . . . . . . : ',
    'win.ipconfig.ipv4': '   Dirección IPv4. . . . . . . . . . . . . . : ',
    'win.ipconfig.mask': '   Máscara de subred . . . . . . . . . . . . : ',
    'win.ipconfig.gateway': '   Puerta de enlace predeterminada . . . . . : ',
    'win.ipconfig.badArguments': 'Error: línea de comandos desconocida o incompleta.',

    'win.route.interfaceList': 'Lista de interfaces',
    'win.route.tableTitle': 'IPv4 Tabla de enrutamiento',
    'win.route.active': 'Rutas activas:',
    'win.route.columns': 'Destino de red        Máscara de red   Puerta de enlace   Interfaz  Métrica',
    'win.route.onLink': 'En vínculo',
    'win.route.persistent': 'Rutas persistentes:',
    'win.route.none': '  Ninguno',
    'win.route.ok': ' Correcto',
    'win.route.addFailed': 'Error en la adición de la ruta: {reason}',
    'win.route.changeFailed': 'Error en el cambio de ruta: {reason}',
    'win.route.deleteFailed': 'Error en la eliminación de la ruta: {reason}',
    'win.route.badGateway': 'El índice de interfaz es erróneo o la puerta de enlace no está en la misma red que la interfaz. Compruebe la Tabla de direcciones IP para el equipo.',
    'win.route.badMask': 'El parámetro de máscara especificado no es válido. (Destino & Máscara) != Destino.',
    'win.route.notFound': 'No se encontró el elemento.',
    'win.route.exists': 'El objeto ya existe.',
    'win.route.conflict': [
      '[netlab] Ya hay una ruta a esa red. Un Windows real admitiría las dos y',
      'elegiría por la métrica; aquí, borra antes la que hay (route delete)',
      'o cámbiala (route change).',
    ].join('\n'),
    'win.route.badArgument': 'route: el argumento {argument} no es válido',
    'win.route.badGatewayAddress': 'route: el argumento {argument} no es válido',
    'win.route.usage': [
      'Uso: route print [patrón]',
      '     route add|change destino [mask máscara] puerta_de_enlace',
      '     route delete destino [mask máscara] [puerta_de_enlace]',
    ].join('\n'),

    'win.ping.header': 'Haciendo ping a {target} con 32 bytes de datos:',
    'win.ping.reply': 'Respuesta desde {ip}: bytes=32 {time} TTL={ttl}',
    'win.ping.timeBelow': 'tiempo<1m',
    'win.ping.timeOne': 'tiempo=1ms',
    'win.ping.netUnreachable': 'Respuesta desde {ip}: Red de destino inaccesible.',
    'win.ping.hostUnreachable': 'Respuesta desde {ip}: Host de destino inaccesible.',
    'win.ping.ttlExpired': 'Respuesta desde {ip}: TTL expirado en tránsito.',
    'win.ping.transmitFailed': 'PING: error en la transmisión. Error general.',
    'win.ping.statistics': 'Estadísticas de ping para {target}:',
    'win.ping.packets': '    Paquetes: enviados = {sent}, recibidos = {received}, perdidos = {lost}\n    ({percent}% perdidos),',
    'win.ping.times': 'Tiempos aproximados de ida y vuelta en milisegundos:',
    'win.ping.summary': '    Mínimo = {min}ms, Máximo = {max}ms, Media = {average}ms',
    'win.ping.unknownHost': 'La solicitud de ping no pudo encontrar el host {target}. Compruebe el nombre y\nvuelva a intentarlo.',
    'win.ping.noTarget': 'Debe especificar la dirección IP.',
    'win.ping.badOption': 'Opción incorrecta {option}.',
    'win.ping.needValue': 'Se debe suministrar un valor para la opción {option}.',
    'win.ping.badCount': 'Valor incorrecto para la opción {option}, el intervalo válido es de 1 a {max}.',

    'win.tracert.header': 'Traza a {target} sobre caminos de {hops} saltos como máximo.',
    'win.tracert.netUnreachable': ' informes: Red de destino inaccesible.',
    'win.tracert.hostUnreachable': ' informes: Host de destino inaccesible.',
    'win.tracert.generalFailure': 'Error general.',
    'win.tracert.done': 'Traza completa.',
    'win.tracert.unknownHost': 'No se puede resolver el nombre del sistema de destino {target}.',
    'win.tracert.usage': 'Uso: tracert [-d] [-h saltos_máximos] nombre_destino',
    'win.tracert.badOption': '{option} no es una opción válida.',
    'win.tracert.badValue': 'Valor incorrecto de la opción {option}.',

    'win.netsh.usage': [
      'De netsh, este laboratorio solo tiene:',
      '  netsh interface ipv4 show interface [interfaz]',
      '  netsh interface ipv4 set interface <interfaz> forwarding=<enabled|disabled>',
      '  netsh interface ipv4 set address <interfaz> static <ip> <máscara> [puerta]',
      '  netsh interface ipv4 add address <interfaz> <ip> <máscara>',
      '  netsh interface ipv4 delete address <interfaz> <ip>',
    ].join('\n'),
    'win.netsh.ok': 'Aceptar\n',
    'win.netsh.exists': 'El objeto ya existe.\n',
    'win.netsh.notFound': 'No se encontró el elemento.\n',
    'win.netsh.invalidAddress': 'El parámetro no es correcto.\n',
    'win.netsh.unknownCommand': 'No se encuentra el comando: {command}',
    'win.netsh.unknownInterface': 'El nombre de archivo, el nombre de directorio o la sintaxis de la etiqueta del volumen no son correctos.\n',
    'win.netsh.badArgument': '\'{argument}\' no es un argumento válido para este comando.',
    'win.netsh.badValue': '\'{value}\' no es un valor aceptable para \'{tag}\'.',
    'win.netsh.missing': 'No se han indicado uno o más parámetros esenciales.\nCompruebe los parámetros requeridos y vuelva a escribirlos.',
    'win.netsh.listColumns': 'Índ     Mét         MTU         Estado              Nombre',
    'win.netsh.interface': [
      '',
      'Parámetros de la interfaz {name}',
      '----------------------------------------------',
      'IfLuid                             : {luid}',
      'IfIndex                            : {number}',
      'Estado                              : connected',
      'Métrica                             : {metric}',
      'MTU del vínculo                           : 1500 bytes',
      'Tiempo de accesibilidad                     : 15500 ms',
      'Tiempo de accesibilidad base                : 30000 ms',
      'Intervalo de retransmisión            : 1000 ms',
      'Transmisiones DAD                      : 3',
      'Longitud de prefijo de sitio                 : 64',
      'Id. de sitio                            : 1',
      'Reenvío                         : {forwarding}',
      'Anuncios                        : disabled',
      'Detección de vecinos                 : enabled',
      'Detección de inaccesibilidad de vecinos  : enabled',
      'Detección de enrutador                   : dhcp',
      'Configuración de dirección administrada      : enabled',
      'Otra configuración con estado       : enabled',
      'Envíos no seguros del host                    : disabled',
      'Recepciones no seguras del host                 : disabled',
      'Usar métrica automática               : enabled',
      'Omitir rutas predeterminadas              : disabled',
      'Duración de enrutador anunciada         : 1800 segundos',
      'Anunciar ruta predeterminada            : disabled',
      'Límite de saltos actual                  : 0',
      'Forzar patrones de reactivación de ARPND       : disabled',
      'Patrones de reactivación de MAC dirigida      : disabled',
      'Capacidad ECN                     : application',
      'Configuración de DNS basada en RA (RFC 6106)     : disabled',
      'Coexistencia de DHCP y direcciones IP estáticas         : disabled',
      '',
    ].join('\n'),

    'tutor.hint': 'Pista',
    'tutor.hintPrefix': 'Pista: ',
    'tutor.undo': 'Deshacer',
    'tutor.reset': 'Reiniciar',
    'tutor.goal': 'Objetivo',
    'tutor.intro': 'Introducción',
    'tutor.introShort': 'Leer',
    'tutor.returnShort': 'Volver',
    'tutor.progress': 'Objetivo {met} de {total}',
    'tutor.skipTo': 'Ir al {tab}',
    'tutor.returnTo': 'Volver a «{title}»',
    'tutor.leaveWarning': 'Si vas ahora a la Academia, perderás los cambios que has hecho en este reto.',
    'tutor.leaveStay': 'Quedarme',
    'tutor.leaveGo': 'Ir a la Academia',
    'tutor.previous': 'Anterior',
    'tutor.next': 'Siguiente',
    'tutor.play': '¡A jugar!',
    'tutor.constraints': 'Sin romper esto',
    'tutor.note': 'Escribe comandos en el terminal; el objetivo se comprueba tras cada uno.',
    'tutor.stepDone': 'Paso completado',
    'tutor.challengeDone': '¡Reto superado!',
    'tutor.log': 'Registro recuperado',
    'log.title': 'Registro de bitácora de {host} ({kind})',
    'log.origin': 'obtenido al acceder',
    'tutor.trainingDone': 'Entrenamiento completado.',
    'tutor.groupDone': '¡Has completado {tab}!',
    'tutor.nextGroupSoon': 'El siguiente nivel llegará pronto.',
    'tutor.keepTrying': 'Seguir probando',
    'tutor.seeResult': 'Ver resultado',
    'tutor.result': 'Resultado',
    'tutor.nextStep': 'Siguiente paso',
    'tutor.nextChallenge': 'Siguiente reto',

    'mask.aid': 'Probar máscaras',
    'mask.label': 'Máscara',
    'mask.bigger': '← red más grande',
    'mask.smaller': 'red más pequeña →',
    'mask.range': 'Red {network}: de {first} a {last}',
    'mask.same': 'Misma red: se hablan directamente, sin router.',
    'mask.different': 'Redes distintas: necesitan un router.',
    'mask.try': 'Elegir {mask}',

    'map.label': 'Mapa',
    'map.discovered': '{count} de {total} máquinas descubiertas',
    'map.pickMachine': 'Pasa el ratón por una máquina para ver qué es. Púlsala para dejar aquí su descripción y su registro, si lo tiene.',
    'map.legend': 'Leyenda de colores',
    'map.legendConsole': 'Tu terminal',
    'map.legendRouter': 'Router, o servidor que une dos redes',
    'map.legendServer': 'Servidor',
    'map.legendCorporate': 'Máquina de la sede',
    'map.legendDown': 'Router apagado y sus cables',
    'map.legendEmergency': 'Cable de la red de emergencia',
    'map.legendUnknown': 'Por descubrir',
    'map.logMark': 'registro',
    'map.down': 'caído',
    'map.diary': 'Diario · {count} de {total} registros',
    'map.missingOne': '1 registro por recuperar',
    'map.missingMany': '{count} registros por recuperar',
    'map.close': 'Cerrar',

    'story.label': 'Historia',
    'story.hide': 'No volver a mostrar',
    'story.start': 'Empezar',
    'story.ending': 'Transmisión final',
    'story.close': 'Cerrar',
    'sequel.part': '2.ª parte:',
    'sequel.header': 'NETPOLAR · SEGUNDA PARTE · EN DESARROLLO',
    'sequel.what': 'netpolar es la continuación de netlab: la historia sigue, pero aprendes otro tipo de comandos.',
    'sequel.learn': 'Aquí reparas redes que puedes ver en el dibujo. Allí llegas a una red de la que no sabes nada: tienes que descubrir qué máquinas hay, examinarlas e intentar acceder a ellas.',
    'sequel.status': 'Está en desarrollo: por ahora solo se puede jugar el principio, y los retos pueden cambiar.',
    'sequel.go': 'Ir a netpolar ↗',

    'topology.diagram': 'Esquema de red del reto {title}',
    'topology.enlarge': 'Ampliar',
    'topology.fit': 'Ver entero',
    'topology.router': 'router',
    'topology.terminal': 'terminal',
    'topology.server': 'servidor',
    'topology.console': 'estás aquí',
    'topology.undiscovered': 'sin descubrir',
    'topology.ttl': 'TTL {ttl}',
    'topology.noAddress': 'sin dirección',
    'topology.addressesOf': 'Direcciones de {host}',
    'topology.noRoute': 'sin ruta',
    'topology.noArp': 'ARP sin respuesta',
    'topology.ttlExpired': 'TTL agotado',
    'topology.dropped': 'descartado',
    'topology.prohibited': 'prohibido',
    'topology.unreachable': 'inaccesible',
    'topology.failed': 'fallo',
    'topology.lookupVia': 'se lo daría a {ip}',
    'topology.lookupDirect': 'entrega directa',
    'topology.lookupLocal': 'es esta misma máquina',
    'topology.silentHop': 'salto {ttl}: * * *',
    'topology.noAnswer': 'sin respuesta',
  },
  en: {
    'app.title': 'netlab - learn IP routing',
    'app.loadError': 'The game could not be loaded ({message}). Open the page from a local server: run "uv run serve.py" in the project folder and visit http://localhost:8000.',
    'language.code': 'ES',
    'language.switch': 'Cambiar a español',

    'stats.notice': 'Visits and challenges started and solved are counted, without cookies. What you type in the terminal is never sent.',
    'stats.link': 'More information',

    'topbar.levels': 'Levels',
    'topbar.menu': 'Menu',
    'rotate.title': 'Turn your phone',
    'rotate.text': 'Held upright, everything fits in one screen.',
    'rotate.dismiss': 'Continue anyway',
    'topbar.map': 'Map',
    'topbar.story': 'Story',
    'topbar.sound': 'Sound',
    'pane.console': 'Terminal',
    'system.label': 'Operating system',
    'pane.topology': 'Network diagram',
    'pane.tutor': 'Tutor',

    'unit.step': 'Step',
    'unit.challenge': 'Challenge',
    'location.title': '{unit} {position} of {total}: {title}',
    'location.lockedTip': 'Complete {unit} {position} to unlock this one',
    'location.lockedLabel': '{unit} {position}: locked',
    'location.dotLabel': '{unit} {position}: {title}',
    'tab.soon': 'Coming soon',
    'tab.lockedTip': 'Complete {tab} to unlock it',

    'console.banner': 'netlab - terminal of {host}. Type "help" to see the available commands. Press an address or a machine on the drawing to write its IP.',
    'console.input': 'Command terminal',

    'keypad.label': 'Command words',
    'keypad.back': 'Delete last',
    'keypad.run': 'Run',

    'shell.help': [
      'Commands available in this lab:',
      '  ip addr                                     shows the interfaces and their addresses',
      '  ip addr add <ip>/<mask> dev <interface>     gives an address to an interface',
      '  ip addr del <ip>/<mask> dev <interface>     takes an address off an interface',
      '  ip route                                    shows the routing table',
      '  ip route add <prefix> via <gateway>         adds a route (optional: dev <interface>)',
      '  ip route add <prefix> dev <interface>       adds a direct route: the network is on your cable',
      '  ip route del <prefix>                       deletes a route',
      '  ip route replace <prefix> via <gateway>     adds a route or replaces the existing one',
      '  ip route get <ip>                           tells which route a packet to that IP would use',
      '  ip route get <ip> from <ip> iif <interface> the same, for a packet of another host that comes in there',
      '  ip route add blackhole <prefix>             throws away what goes there, silently (also with del and replace)',
      '  ip route add prohibit <prefix>              throws it away and says it is prohibited (also unreachable)',
      '  ip route show table <table>                 shows another routing table',
      '  ip route add <prefix> via <gateway> table <table>    adds a route to another table (also with del and replace)',
      '  ip rule                                     shows the rules that choose the table',
      '  ip rule add from <prefix> table <table>     adds a rule (optional: priority <number>)',
      '  ip rule del from <prefix> table <table>     deletes a rule (or by its number: ip rule del priority <number>)',
      '  ping [-c N] <ip>                            sends test packets (ICMP echo)',
      '  traceroute <ip>                             shows, hop by hop, which way a packet goes',
      '  sysctl net.ipv4.ip_forward                  tells whether this host forwards the packets of others',
      '  sysctl -w net.ipv4.ip_forward=<0|1>         turns that forwarding off or on',
      '  ssh <host|ip>                               opens a session on another host',
      '  exit                                        goes back to the previous host',
      '  clear                                       clears the terminal',
      '  help                                        shows this help',
    ].join('\n'),

    'win.banner': 'netlab - terminal of {host}, as administrator. Type "help" to see the available commands. Press an address or a machine on the drawing to write its IP.',
    'win.help': [
      'Commands available in this lab:',
      '  ipconfig                 shows the interfaces and their addresses',
      '  ipconfig /all            adds the physical (MAC) address',
      '  route print              shows the routing table',
      '  route add <net> mask <mask> <gateway>',
      '                           adds a route',
      '  route change <net> mask <mask> <gateway>',
      '                           changes the gateway of a route',
      '  route delete <net>       deletes a route',
      '  ping [-n N] <ip>         sends test packets (ICMP echo)',
      '  tracert [-d] [-h N] <ip> shows the routers on the way',
      '  netsh interface ipv4 show interface <interface>',
      '                           tells, among other things, whether it forwards packets',
      '  netsh interface ipv4 set interface <interface> forwarding=<enabled|disabled>',
      '                           turns that forwarding on or off',
      '  netsh interface ipv4 set address <interface> static <ip> <mask> [gateway]',
      '                           changes the address of an interface for this one',
      '  netsh interface ipv4 add address <interface> <ip> <mask>',
      '                           gives it one more address',
      '  netsh interface ipv4 delete address <interface> <ip>',
      '                           takes an address off it',
      '  ssh <host|ip>            opens a session on another host',
      '  exit                     goes back to the previous host',
      '  cls                      clears the terminal',
      '  help                     shows this help',
    ].join('\n'),
    'win.unknownCommand': '\'{command}\' is not recognized as an internal or external command,\noperable program or batch file.',
    'win.timeout': 'Request timed out.',

    'win.ipconfig.title': 'Windows IP Configuration',
    'win.ipconfig.adapter': 'Ethernet adapter {name}:',
    'win.ipconfig.mac': '   Physical Address. . . . . . . . . : ',
    'win.ipconfig.ipv4': '   IPv4 Address. . . . . . . . . . . : ',
    'win.ipconfig.mask': '   Subnet Mask . . . . . . . . . . . : ',
    'win.ipconfig.gateway': '   Default Gateway . . . . . . . . . : ',
    'win.ipconfig.badArguments': 'Error: unrecognized or incomplete command line.',

    'win.route.interfaceList': 'Interface List',
    'win.route.tableTitle': 'IPv4 Route Table',
    'win.route.active': 'Active Routes:',
    'win.route.columns': 'Network Destination        Netmask          Gateway       Interface  Metric',
    'win.route.onLink': 'On-link',
    'win.route.persistent': 'Persistent Routes:',
    'win.route.none': '  None',
    'win.route.ok': ' OK!',
    'win.route.addFailed': 'The route addition failed: {reason}',
    'win.route.changeFailed': 'The route change failed: {reason}',
    'win.route.deleteFailed': 'The route deletion failed: {reason}',
    'win.route.badGateway': 'Either the interface index is wrong or the gateway does not lie on the same network as the interface. Check the IP Address Table for the machine.',
    'win.route.badMask': 'The specified mask parameter is invalid. (Destination & Mask) != Destination.',
    'win.route.notFound': 'Element not found.',
    'win.route.exists': 'The object already exists.',
    'win.route.conflict': [
      '[netlab] There is already a route to that network. Real Windows would',
      'accept both and choose by metric; here, delete the existing one first',
      '(route delete) or change it (route change).',
    ].join('\n'),
    'win.route.badArgument': 'route: bad argument {argument}',
    'win.route.badGatewayAddress': 'route: bad gateway address {argument}',
    'win.route.usage': [
      'Usage: route print [pattern]',
      '       route add|change destination [mask netmask] gateway',
      '       route delete destination [mask netmask] [gateway]',
    ].join('\n'),

    'win.ping.header': 'Pinging {target} with 32 bytes of data:',
    'win.ping.reply': 'Reply from {ip}: bytes=32 {time} TTL={ttl}',
    'win.ping.timeBelow': 'time<1ms',
    'win.ping.timeOne': 'time=1ms',
    'win.ping.netUnreachable': 'Reply from {ip}: Destination net unreachable.',
    'win.ping.hostUnreachable': 'Reply from {ip}: Destination host unreachable.',
    'win.ping.ttlExpired': 'Reply from {ip}: TTL expired in transit.',
    'win.ping.transmitFailed': 'PING: transmit failed. General failure.',
    'win.ping.statistics': 'Ping statistics for {target}:',
    'win.ping.packets': '    Packets: Sent = {sent}, Received = {received}, Lost = {lost} ({percent}% loss),',
    'win.ping.times': 'Approximate round trip times in milli-seconds:',
    'win.ping.summary': '    Minimum = {min}ms, Maximum = {max}ms, Average = {average}ms',
    'win.ping.unknownHost': 'Ping request could not find host {target}. Please check the name and try again.',
    'win.ping.noTarget': 'IP address must be specified.',
    'win.ping.badOption': 'Bad option {option}.',
    'win.ping.needValue': 'Value must be supplied for option {option}.',
    'win.ping.badCount': 'Bad value for option {option}, valid range is from 1 to {max}.',

    'win.tracert.header': 'Tracing route to {target} over a maximum of {hops} hops',
    'win.tracert.netUnreachable': ' reports: Destination net unreachable.',
    'win.tracert.hostUnreachable': ' reports: Destination host unreachable.',
    'win.tracert.generalFailure': 'General failure.',
    'win.tracert.done': 'Trace complete.',
    'win.tracert.unknownHost': 'Unable to resolve target system name {target}.',
    'win.tracert.usage': 'Usage: tracert [-d] [-h maximum_hops] target_name',
    'win.tracert.badOption': '{option} is not a valid command option.',
    'win.tracert.badValue': 'Bad value for option {option}.',

    'win.netsh.usage': [
      'The only part of netsh in this lab:',
      '  netsh interface ipv4 show interface [interface]',
      '  netsh interface ipv4 set interface <interface> forwarding=<enabled|disabled>',
      '  netsh interface ipv4 set address <interface> static <ip> <mask> [gateway]',
      '  netsh interface ipv4 add address <interface> <ip> <mask>',
      '  netsh interface ipv4 delete address <interface> <ip>',
    ].join('\n'),
    'win.netsh.ok': 'Ok.\n',
    'win.netsh.exists': 'The object already exists.\n',
    'win.netsh.notFound': 'Element not found.\n',
    'win.netsh.invalidAddress': 'The parameter is incorrect.\n',
    'win.netsh.unknownCommand': 'The following command was not found: {command}.',
    'win.netsh.unknownInterface': 'The filename, directory name, or volume label syntax is incorrect.\n',
    'win.netsh.badArgument': '\'{argument}\' is not a valid argument for this command.',
    'win.netsh.badValue': '\'{value}\' is not an acceptable value for \'{tag}\'.',
    'win.netsh.missing': 'One or more essential parameters were not entered.\nVerify the required parameters, and reenter them.',
    'win.netsh.listColumns': 'Idx     Met         MTU          State                Name',
    'win.netsh.interface': [
      '',
      'Interface {name} Parameters',
      '----------------------------------------------',
      'IfLuid                             : {luid}',
      'IfIndex                            : {number}',
      'State                              : connected',
      'Metric                             : {metric}',
      'Link MTU                           : 1500 bytes',
      'Reachable Time                     : 15500 ms',
      'Base Reachable Time                : 30000 ms',
      'Retransmission Interval            : 1000 ms',
      'DAD Transmits                      : 3',
      'Site Prefix Length                 : 64',
      'Site Id                            : 1',
      'Forwarding                         : {forwarding}',
      'Advertising                        : disabled',
      'Neighbor Discovery                 : enabled',
      'Neighbor Unreachability Detection  : enabled',
      'Router Discovery                   : dhcp',
      'Managed Address Configuration      : enabled',
      'Other Stateful Configuration       : enabled',
      'Weak Host Sends                    : disabled',
      'Weak Host Receives                 : disabled',
      'Use Automatic Metric               : enabled',
      'Ignore Default Routes              : disabled',
      'Advertised Router Lifetime         : 1800 seconds',
      'Advertise Default Route            : disabled',
      'Current Hop Limit                  : 0',
      'Force ARPND Wake up patterns       : disabled',
      'Directed MAC Wake up patterns      : disabled',
      'ECN capability                     : application',
      'RA Based DNS Config (RFC 6106)     : disabled',
      'DHCP/Static IP coexistence         : disabled',
      '',
    ].join('\n'),

    'tutor.hint': 'Hint',
    'tutor.hintPrefix': 'Hint: ',
    'tutor.undo': 'Undo',
    'tutor.reset': 'Reset',
    'tutor.goal': 'Goal',
    'tutor.intro': 'Introduction',
    'tutor.introShort': 'Read',
    'tutor.returnShort': 'Go back',
    'tutor.progress': 'Goal {met} of {total}',
    'tutor.skipTo': 'Go to {tab}',
    'tutor.returnTo': 'Back to “{title}”',
    'tutor.leaveWarning': 'If you go to the Academy now, you will lose the changes you have made in this challenge.',
    'tutor.leaveStay': 'Stay here',
    'tutor.leaveGo': 'Go to the Academy',
    'tutor.previous': 'Previous',
    'tutor.next': 'Next',
    'tutor.play': 'Let\'s play!',
    'tutor.constraints': 'Without breaking this',
    'tutor.note': 'Type commands in the terminal; the goal is checked after each one.',
    'tutor.stepDone': 'Step completed',
    'tutor.challengeDone': 'Challenge completed!',
    'tutor.log': 'Recovered log',
    'log.title': 'Logbook of {host} ({kind})',
    'log.origin': 'obtained on access',
    'tutor.trainingDone': 'Training completed.',
    'tutor.groupDone': 'You have completed {tab}!',
    'tutor.nextGroupSoon': 'The next level is coming soon.',
    'tutor.keepTrying': 'Keep experimenting',
    'tutor.seeResult': 'See the result',
    'tutor.result': 'Result',
    'tutor.nextStep': 'Next step',
    'tutor.nextChallenge': 'Next challenge',

    'mask.aid': 'Try masks',
    'mask.label': 'Mask',
    'mask.bigger': '← bigger network',
    'mask.smaller': 'smaller network →',
    'mask.range': 'Network {network}: from {first} to {last}',
    'mask.same': 'Same network: they talk directly, with no router.',
    'mask.different': 'Different networks: they need a router.',
    'mask.try': 'Choose {mask}',

    'map.label': 'Map',
    'map.discovered': '{count} of {total} hosts discovered',
    'map.pickMachine': 'Hover over a machine to see what it is. Click it to keep its description here, with its log if it has one.',
    'map.legend': 'Colour legend',
    'map.legendConsole': 'Your terminal',
    'map.legendRouter': 'Router, or server joining two networks',
    'map.legendServer': 'Server',
    'map.legendCorporate': 'Machine owned by HQ',
    'map.legendDown': 'Router switched off, and its cables',
    'map.legendEmergency': 'Emergency network cable',
    'map.legendUnknown': 'Not discovered yet',
    'map.logMark': 'log',
    'map.down': 'down',
    'map.diary': 'Diary · {count} of {total} logs',
    'map.missingOne': '1 log still to recover',
    'map.missingMany': '{count} logs still to recover',
    'map.close': 'Close',

    'story.label': 'Story',
    'story.hide': 'Don\'t show again',
    'story.start': 'Start',
    'story.ending': 'Final transmission',
    'story.close': 'Close',
    'sequel.part': 'Part 2:',
    'sequel.header': 'NETPOLAR · PART TWO · IN DEVELOPMENT',
    'sequel.what': 'netpolar is the sequel to netlab: the story goes on, but you learn a different kind of commands.',
    'sequel.learn': 'Here you repair networks you can see on the drawing. There you reach a network you know nothing about: you have to discover which machines it has, examine them and try to get into them.',
    'sequel.status': 'It is in development: for now only the beginning can be played, only in Spanish, and the challenges may change.',
    'sequel.go': 'Go to netpolar ↗',

    'topology.diagram': 'Network diagram of challenge {title}',
    'topology.enlarge': 'Enlarge',
    'topology.fit': 'Fit',
    'topology.router': 'router',
    'topology.terminal': 'terminal',
    'topology.server': 'server',
    'topology.console': 'you are here',
    'topology.undiscovered': 'undiscovered',
    'topology.ttl': 'TTL {ttl}',
    'topology.noAddress': 'no address',
    'topology.addressesOf': 'Addresses of {host}',
    'topology.noRoute': 'no route',
    'topology.noArp': 'no ARP reply',
    'topology.ttlExpired': 'TTL expired',
    'topology.dropped': 'dropped',
    'topology.prohibited': 'prohibited',
    'topology.unreachable': 'unreachable',
    'topology.failed': 'failed',
    'topology.lookupVia': 'would hand it to {ip}',
    'topology.lookupDirect': 'direct delivery',
    'topology.lookupLocal': 'this very machine',
    'topology.silentHop': 'hop {ttl}: * * *',
    'topology.noAnswer': 'no answer',
  },
};

/** @type {Language} */
let language = DEFAULT_LANGUAGE;

/**
 * Tells whether a value is a supported language code.
 * @param {*} value - Value to check.
 * @returns {boolean} True for "es" and "en".
 */
function isLanguage(value) {
  return value === 'es' || value === 'en';
}

/**
 * Returns the current language.
 * @returns {Language} Current language code.
 */
export function getLanguage() {
  return language;
}

/**
 * Changes the current language. Unsupported values are ignored.
 * @param {string} value - "es" or "en".
 * @returns {void}
 */
export function setLanguage(value) {
  if (isLanguage(value)) {
    language = value;
  }
}

/**
 * Reads the language chosen in an earlier visit.
 * @returns {Language} Stored language, or Spanish when nothing valid is stored or storage is blocked.
 */
export function loadStoredLanguage() {
  try {
    const stored = globalThis.localStorage.getItem(LANGUAGE_KEY);
    return isLanguage(stored) ? stored : DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

/**
 * Remembers the current language for the next visit. Does nothing when storage is blocked.
 * @returns {void}
 */
export function storeLanguage() {
  try {
    globalThis.localStorage.setItem(LANGUAGE_KEY, language);
  } catch {
    // Storage blocked: the choice is simply not remembered.
  }
}

/**
 * Returns a UI string in the current language.
 * @param {string} key - String key.
 * @param {Object<string, (string|number)>} [params] - Values for the "{name}" marks of the string.
 * @returns {string} The string (Spanish when missing in the current language, the key when unknown).
 */
export function t(key, params = {}) {
  const text = STRINGS[language][key] ?? STRINGS[DEFAULT_LANGUAGE][key] ?? key;
  return text.replace(/\{(\w+)\}/g, (mark, name) => (name in params ? String(params[name]) : mark));
}

/**
 * Picks the translation of one text.
 * @param {*} base - Spanish value.
 * @param {*} translated - Value found in the translation file.
 * @returns {*} The translation when both are texts and it is not empty, otherwise the base value.
 */
function pickText(base, translated) {
  return typeof base === 'string' && typeof translated === 'string' && translated !== '' ? translated : base;
}

/**
 * Translates a list item by item. A list whose length differs from the Spanish one is ignored as a whole.
 * @param {Array} base - Spanish list.
 * @param {*} translated - List found in the translation file.
 * @param {function(*, *): *} overlayItem - Combines a Spanish item with its translation.
 * @returns {Array} The translated list, or the base list.
 */
function overlayList(base, translated, overlayItem) {
  if (!Array.isArray(base) || !Array.isArray(translated) || base.length !== translated.length) {
    return base;
  }
  return base.map((item, i) => overlayItem(item, translated[i]));
}

/**
 * Applies the English texts of a level file. Only text fields change; the network and goals never do.
 * @param {Object} level - Spanish level definition.
 * @param {Object|null} text - Contents of levels/en/<level id>.json, or null to keep Spanish.
 * @returns {Object} Level with the translated texts (the same object when there is nothing to apply).
 */
export function overlayLevel(level, text) {
  if (!text) {
    return level;
  }
  const result = {
    ...level,
    title: pickText(level.title, text.title),
    intro: overlayList(level.intro, text.intro, (card, translated) => ({
      ...card,
      title: pickText(card.title, translated?.title),
      body: pickText(card.body, translated?.body),
    })),
    goalText: overlayList(level.goalText, text.goalText, pickText),
  };
  if (level.task !== undefined) {
    result.task = {
      text: pickText(level.task.text, text.task?.text),
      waiting: pickText(level.task.waiting, text.task?.waiting),
      done: overlayList(level.task.done, text.task?.done, pickText),
    };
  }
  for (const field of ['hint', 'logTitle', 'log', 'outro']) {
    if (level[field] !== undefined) {
      result[field] = pickText(level[field], text[field]);
    }
  }
  return result;
}

/**
 * Applies the Windows variant of a level file (levels/windows/ or levels/en/windows/). It works like
 * overlayLevel, except that the intro cards replace the whole list, however many there are: Windows
 * mode may need other cards, not only other words.
 * @param {Object} level - Level definition, maybe already translated.
 * @param {Object|null} text - Contents of the Windows file, or null to keep the level as it is.
 * @returns {Object} Level with the Windows texts (the same object when there is nothing to apply).
 */
export function overlayWindowsLevel(level, text) {
  const result = overlayLevel(level, text);
  return Array.isArray(text?.intro) && text.intro.length > 0 ? { ...result, intro: text.intro } : result;
}

/**
 * Applies the English texts of the level index (tabs, group titles and level titles).
 * @param {Object} index - Spanish level index.
 * @param {Object|null} text - Contents of levels/en/index.json, or null to keep Spanish.
 * @returns {Object} Index with the translated texts (the same object when there is nothing to apply).
 */
export function overlayIndex(index, text) {
  if (!text) {
    return index;
  }
  return {
    ...index,
    groups: index.groups.map((group) => ({
      ...group,
      tab: pickText(group.tab, text.groups?.[group.id]?.tab),
      title: pickText(group.title, text.groups?.[group.id]?.title),
      levels: group.levels.map((entry) => ({ ...entry, title: pickText(entry.title, text.levels?.[entry.id]) })),
    })),
  };
}

/**
 * Applies the English texts of a colony map (title, machine details and descriptions).
 * @param {Object} map - Spanish map file.
 * @param {Object|null} text - Contents of levels/en/map.json, or null to keep Spanish.
 * @returns {Object} Map with the translated texts (the same object when there is nothing to apply).
 */
export function overlayMap(map, text) {
  if (!text) {
    return map;
  }
  return {
    ...map,
    title: pickText(map.title, text.title),
    nodes: map.nodes.map((node) => ({
      ...node,
      detail: pickText(node.detail, text.nodes?.[node.name]),
      about: pickText(node.about, text.about?.[node.name]),
    })),
  };
}

/**
 * Applies the English texts of the opening story.
 * @param {Object} story - Spanish story file.
 * @param {Object|null} text - Contents of levels/en/story.json, or null to keep Spanish.
 * @returns {Object} Story with the translated texts (the same object when there is nothing to apply).
 */
export function overlayStory(story, text) {
  if (!text) {
    return story;
  }
  return {
    ...story,
    header: pickText(story.header, text.header),
    paragraphs: overlayList(story.paragraphs, text.paragraphs, pickText),
    signature: pickText(story.signature, text.signature),
  };
}
