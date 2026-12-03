# Atribución de las imágenes de referencia

Yang, Jiancheng; Shi, Rui; Wei, Donglai; Liu, Zequan; Zhao, Lin; Ke, Bilian; Pfister, Hanspeter; Ni, Bingbing. **MedMNIST+**, versión 3.0, Zenodo, 2024. [Registro y archivos oficiales](https://doi.org/10.5281/zenodo.10519652). [Licencia Creative Commons Atribución 4.0 Internacional](https://creativecommons.org/licenses/by/4.0/).

Referencias de MedMNIST: [Yang et al., Scientific Data (2023)](https://doi.org/10.1038/s41597-022-01721-8) y [Yang, Shi y Ni, ISBI (2021)](https://doi.org/10.1109/ISBI48211.2021.9434062).

| Subconjunto | Fuente original indicada por MedMNIST |
| --- | --- |
| OrganAMNIST | LiTS de Bilic et al. y localización de órganos de Xu et al. |
| BreastMNIST | *Dataset of breast ultrasound images*, Al-Dhabyani et al. |
| PneumoniaMNIST | *Identifying Medical Diagnoses and Treatable Diseases by Image-Based Deep Learning*, Kermany et al., y su conjunto de radiografías pediátricas. |

Las referencias completas de las fuentes originales están en la [página oficial de MedMNIST v2](https://medmnist.com/v2).

Se seleccionaron 25 matrices distintas por subconjunto de prueba y se convirtieron de NPY a PNG RGB de 128 × 128 con canales iguales, sin reescalar. Se omitieron las etiquetas y se añadió un nombre local. El manifiesto conserva el subconjunto, el índice y el SHA-256 de cada PNG.

Estas imágenes proceden de un conjunto de referencia y se reutilizan en informes simulados con fines académicos. Carecen de validez clínica en SIAE-HRA y no se corresponden con el DNI consultado.

## Resonancia magnética cerebral

Jun Cheng. *brain tumor dataset*, versión 8, Figshare, 2024. [Registro oficial y licencia CC BY 4.0](https://doi.org/10.6084/m9.figshare.1512427.v8). Se utilizó únicamente el archivo `brainTumorDataPublic_1-766.zip` ([archivo oficial](https://ndownloader.figshare.com/files/3381290), MD5 `74b949ad33f042e6e103523091cd1428`).

Se seleccionaron 25 cortes distintos. Se extrajo únicamente la matriz de intensidades dentro de cada MATLAB, se corrigió la orientación matricial y se normalizaron los píxeles a escala de grises de 8 bits para generar los PNG. Los PNG y su manifiesto usan códigos locales y SHA-256. Se omitieron los identificadores, nombres de archivo de origen, etiquetas, máscaras y metadatos del dataset. El ZIP con los originales no se distribuye con el proyecto.
