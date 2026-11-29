# Solar Roof Studio

Aplicación web (HTML + JavaScript, sin servidor ni coste). Para abrirla hay que servir la carpeta por http
(p. ej. `python3 -m http.server 8765` y abrir http://localhost:8765, o subirla a Firebase Hosting / GitHub Pages).
Los módulos no funcionan abriendo index.html con doble clic (file://).

## Uso corto
1. Ubicación: busca una dirección (ortofoto Esri o PNOA) o sube una foto/captura de Google Earth. Si es foto, indica latitud/longitud y calibra la escala con una medida conocida (paso 2, botón 📏).
2. Medición: dibuja cada faldón (o 🏢 Contorno OSM). Pon inclinación y acimut (hay «sugerir acimut»). Ves área en planta y real.
3. Obstáculos: chimeneas, claraboyas, retranqueo y pasillos.
4. Placas: catálogo editable, colocación automática o a mano (arrastrar, R para girar, Supr).
5. Sombras: vecinos de OSM, cálculo por placa, mapa de calor, sombras proyectadas por hora.
6. Producción: irradiancia real ERA5 (Open-Meteo), 3 escenarios, autoconsumo hora a hora, batería, amortización, CO2.
7. Plano técnico PNG/PDF y lista de materiales CSV.
8. Presentación: informe con marca del instalador, modo pantalla completa.
9. 3D: modelo con sombras, sol animado, vídeo de dron MP4 (1080p) y visor 3D autónomo en un solo .html.
10. Proyectos: clientes y edificios, versiones, duplicar, ZIP con todo, importar/exportar.

## Límites de precisión
- Medidas sobre ortofoto o foto calibrada: ±0,5 m (peor si la foto no es cenital).
- Inclinación y acimut: introducidos o sugeridos, NO medidos con LiDAR. Verificar in situ. (Google Solar API opcional con clave: sin probar.)
- Sombras: obstáculos, otras cubiertas y vecinos de OSM (altura OSM o supuesta de 7 m); no árboles ni autosombreado minuto a minuto. En la cubierta de cálculo se usa 1 punto por placa (rejilla de 3 m si hay más de 400).
- Producción: modelo propio (plano inclinado, temperatura de célula, pérdidas editables). PVGIS no se puede llamar desde el navegador (sin CORS): se intenta por proxy público solo para comparar.
- Economía: hipótesis editables, no es una oferta.
- Datos de Esri: uso orientativo, la fuente se indica en cada plano.
- El vídeo se graba en tiempo real en el navegador (Chrome/Edge: MP4 H.264; otros: WebM).

## Novedades (ronda 2)
- Inclinación: desde pendiente %, desde alturas cumbrera/alero, valores típicos (marcados como estimación), etiquetas OSM (roof:angle, roof:direction) al importar y medición con el sensor del móvil (acimut y pendiente).
- Montaje Este-Oeste para cubiertas planas.
- Tarifa 2.0TD por periodos (precios editables: pon los de tu factura), deducción IRPF 10/20 % (tope 5.000 €), subvención e ICIO; TIR, VAN y coste €/kWh.
- Día típico (junio/diciembre), comparación de ofertas recibidas, sección de trámites y normativa con fuentes.
- Botón "Mi ubicación" (GPS), "Hacer foto" y PWA instalable con caché offline de la app.
Límites: el sensor del móvil solo se probó con eventos simulados; los trámites son orientativos; las subvenciones autonómicas cambian, confirma su vigencia.

## Novedades (ronda 3)
- Diseño eléctrico (paso 7): inversor sugerido (varias unidades si pasa de 50 kW), relación DC/AC, placas por string permitidas (Voc en frío, Vmp en caliente, MPPT), corriente de entrada por MPPT, caídas de tensión CC/CA, protección sugerida, peso por m². Datos del inversor y del panel editables (valores de ejemplo: copia los de las fichas).
- Consumo mensual de la factura (12 valores) para un autoconsumo más realista.
- Sensibilidad (precio instalación, precio luz, consumo, mal año) y flujo de caja a 25 años en CSV.
- Hoja de visita técnica para imprimir. El informe incluye sensibilidad y diseño eléctrico.
Límites: cálculo eléctrico simplificado, no sustituye a la memoria técnica; el inversor de la lista de materiales usa su propia estimación en €/kW.

## Novedades (ronda 4)
- Informe: "Resumen para el cliente" (4 cifras clave y frase en lenguaje llano), "Supuestos del cálculo", "Próximos pasos", contacto y fecha de validez de la propuesta.
- La lista de materiales usa el mismo inversor (nº y kW) que el diseño eléctrico.
- Descarga de contornos OSM con tiempo límite, 2 rondas por servidor y última descarga real guardada como respaldo.
- Resumen: aviso cuando se autoconsume menos del 60 % y desglose de excedentes.
- Arreglo: la pantalla de producción fallaba si el plano se generaba antes de calcular escenarios.

## Novedades (ronda 5)
- "Revisión antes de enseñarlo al cliente" (paso 8): lista de avisos (inclinación estimada, sombras sin calcular, consumo y precios de ejemplo, datos eléctricos de ejemplo, falta de empresa/contacto, instalación grande para el consumo).
- Botón "Ajustar escenario C a mi consumo" (paso 6) y "Copiar resumen" (paso 8, texto para WhatsApp o correo).
- Leyenda del gráfico de flujo de caja sin solapes.

## Novedades (ronda 6)
- Informe conjunto del cliente (paso 10): calcula todos los edificios del cliente actual (sombras, producción y escenario A de cada uno), con tabla resumen, totales (TIR y amortización de los flujos sumados), una diapositiva por edificio y nota de los edificios sin placas.
