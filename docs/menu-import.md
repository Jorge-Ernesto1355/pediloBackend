# Importar menú desde fotos

El dueño sube fotos de su menú impreso, la IA lee categorías, productos y precios, y el dueño revisa un borrador antes de guardar. Nada se escribe en la base de datos hasta que confirma.

Módulo: `src/modules/MenuImport`.

## Endpoints

Los dos requieren sesión y que el usuario administre el negocio (`user.businessId === businessId`) y que el menú sea de ese negocio.

### `POST /api/v1/businesses/:businessId/menus/:menuId/import/scan`

`multipart/form-data` con hasta 4 archivos en el campo `images` (JPG, PNG o WEBP, máx. 8 MB cada uno; el panel ya las manda reducidas a JPEG de máx. 2400 px y ~3.6 MP). Límite: `MENU_SCAN_HOURLY_LIMIT` lecturas por usuario por hora (15 por defecto, en memoria por proceso).

Respuesta `200`:

```json
{
  "draft": {
    "categories": [
      {
        "name": "Tacos",
        "existingCategoryId": "ckx…",
        "products": [
          {
            "name": "Pastor",
            "description": "Con piña y cebolla",
            "price": 25,
            "ingredients": ["Piña", "Cebolla"]
          }
        ]
      }
    ],
    "ingredients": [
      { "name": "Piña", "unit": "G", "existingIngredientId": null },
      { "name": "Cebolla", "unit": "G", "existingIngredientId": "ckx…" }
    ],
    "warnings": ["MISSING_PRICES"]
  }
}
```

- `existingCategoryId`: categoría del menú con el mismo nombre (sin importar mayúsculas ni acentos).
- `price: null`: no se leyó un precio válido; el dueño debe escribirlo.
- `ingredients` (del borrador): cada ingrediente una sola vez, aunque lo usen varios productos. La IA los separa del nombre y la descripción y deja fuera preparaciones y presentación ("gratinado con queso manchego" → `Queso manchego`, "envuelto en tortilla de harina" → `Tortilla de harina`). Nunca agrega ingredientes que no estén escritos. `unit` es una sugerencia (`G`, `ML` o `UNIT`; si la IA no da una válida, `G`) y el dueño la puede cambiar en la revisión, porque en Inventario la unidad no se edita después. `existingIngredientId`: ya hay un ingrediente con ese nombre en el inventario del negocio (sin importar mayúsculas ni acentos, también si está archivado); entonces se usan su nombre y su unidad.
- `recipes`: recetas base sugeridas, sin IA, contando ingredientes repetidos (`domain/RecipeSuggestions.ts`). Por categoría: el grupo más grande de ingredientes que comparten al menos 3 productos y al menos la mitad de la categoría (`Base de Tacos`). En todo el menú: un ingrediente que usan 5 o más productos de 2 o más categorías y que no quedó en una receta por categoría. Máximo 10. Cada una trae `{ name, existingTemplateId, ingredients: string[], products: [{ categoryIndex, productIndex }] }`; `existingTemplateId` es una receta base del negocio con exactamente esos ingredientes (se reutiliza). Nunca trae cantidades.
- `products[].ingredients`: nombres de `ingredients` que usa cada producto. Un producto con tamaños comparte los ingredientes en cada tamaño. Tope: 20 por producto y 200 por lectura.
- `warnings`: `MISSING_PRICES` (hay productos sin precio) y `TRUNCATED` (se recortó a 40 categorías / 300 productos).

### `POST /api/v1/businesses/:businessId/menus/:menuId/import`

JSON con el borrador revisado:

```json
{
  "categories": [
    {
      "existingCategoryId": null,
      "name": "Bebidas",
      "products": [{ "name": "Jamaica", "description": null, "price": 30 }]
    }
  ],
  "ingredients": [{ "name": "Flor de jamaica", "unit": "G" }],
  "recipes": [
    {
      "name": "Base de Bebidas",
      "existingTemplateId": null,
      "lines": [{ "ingredient": "Flor de jamaica", "quantity": 20 }],
      "products": [{ "categoryIndex": 0, "productIndex": 0 }]
    }
  ]
}
```

Cada producto acepta además `ingredients: [{ ingredient, quantity }]` (opcional, máx. 50): su receta propia, para los ingredientes que no le llegan por una receta base (por ejemplo la tortilla de harina de la gringa). Se guardan como renglones de la receta del producto; si el producto ya existía y ya tenía ese ingrediente, conserva su cantidad. Un ingrediente que no existe responde `MENU_IMPORT_INVALID_ITEMS` con `field: "ingredients"` en ese producto. La respuesta trae `productRecipes: [{ product, ingredients: string[] }]`.

`recipes` es opcional (máx. 10). Las cantidades las escribe el dueño en la revisión (por porción, en la unidad del ingrediente); el panel no manda una receta sin cantidades. `products` usa posiciones de este mismo cuerpo. Una receta nueva se crea como receta base de Inventario (nombre de hasta 60 caracteres; si ya existe otra con ese nombre se numera, p. ej. `Base de Tacos 2`) con sus renglones, y se asigna a los productos, también a los que ya existían con ese nombre. Con `existingTemplateId` solo se asigna, sin cambiar sus cantidades. Desde ese momento cada pedido de esos productos descuenta esas cantidades y el cliente puede quitar esos ingredientes.

`ingredients` es opcional (máx. 200; nombre de hasta 80 caracteres, como en Inventario). Se crean en Inventario **sin cantidades ni receta**: no se ligan a los productos, así que no descuentan stock ni habilitan "Sin cebolla" hasta que el dueño arme la receta. Un ingrediente que ya existe con el mismo nombre (sin importar mayúsculas ni acentos) no se crea otra vez ni marca error; si estaba archivado, se restaura.

Todo se guarda en **una transacción**. Las categorías nuevas van al final del menú; si ya existe una con el mismo nombre se reutiliza. Un producto con el mismo nombre que otro de la categoría no se duplica (cuenta en `skippedProducts`). Responde `201` con `{ "result": { "createdCategories", "reusedCategories", "createdProducts", "skippedProducts", "categories", "ingredients" } }`. `categories` trae, en el mismo orden que se enviaron, `{ categoryId, name, status: "created" | "existing", createdProducts: string[], skippedProducts: string[] }`: con eso el panel muestra el guardado categoría por categoría. `ingredients` es `{ created: string[], existing: string[] }`: los que se crearon y los que ya estaban en el inventario. `recipes` es `[{ name, status: "created" | "existing", products: string[] }]`. Al terminar se invalida la caché del menú público.

## Errores

| Código                           | HTTP | Cuándo                                                    |
| -------------------------------- | ---- | --------------------------------------------------------- |
| `MENU_IMPORT_NO_IMAGES`          | 400  | No se adjuntó ninguna foto                                |
| `MENU_IMPORT_UNSUPPORTED_IMAGE`  | 400  | Formato no soportado o archivo que no es imagen           |
| `MENU_IMPORT_TOO_MANY_IMAGES`    | 400  | Más de 4 fotos                                            |
| `MENU_IMPORT_IMAGE_TOO_LARGE`    | 413  | Una foto pesa más de 8 MB                                 |
| `MENU_IMPORT_NOTHING_FOUND`      | 422  | Las fotos no tienen productos legibles                    |
| `MENU_IMPORT_EXTRACTION_FAILED`  | 502  | La IA falló, tardó más de 90 s, se negó o no dio JSON     |
| `MENU_IMPORT_PROVIDER_BUSY`      | 503  | Límite o saturación de Anthropic (5xx se reintenta 1 vez) |
| `MENU_IMPORT_NOT_CONFIGURED`     | 503  | Falta `MENU_SCAN_ANTHROPIC_API_KEY`                       |
| `MENU_IMPORT_CATEGORY_NOT_FOUND` | 404  | `existingCategoryId` ya no pertenece al menú              |
| `MENU_IMPORT_INVALID_ITEMS`      | 400  | Una categoría o producto enviado no pasa la validación    |
| `MENU_IMPORT_CATEGORY_REJECTED`  | 422  | La base de datos rechazó los datos de una categoría       |
| `MENU_IMPORT_RECIPE_INVALID`     | 400  | Una receta usa un ingrediente o producto que no existe    |
| (rate limit)                     | 429  | Se superó el límite de lecturas por hora                  |

Los tres errores del guardado (`MENU_IMPORT_CATEGORY_NOT_FOUND`, `MENU_IMPORT_INVALID_ITEMS` y `MENU_IMPORT_CATEGORY_REJECTED`) traen `error.details.issues`: una lista de `{ categoryIndex, productIndex | null, field, reason }` en posiciones del cuerpo enviado. Solo son índices y un motivo genérico (`required`, `too_long`, `invalid_price`, `too_many`, `not_found`, `rejected`), nunca mensajes de la base de datos; el frontend los traduce a «Horchata en Bebidas: el precio no es válido». El detalle de un rechazo de la base de datos queda en el log del servidor (`[menu-import] category rejected by the database`). `MENU_IMPORT_RECIPE_INVALID` trae `error.details.recipeIndex` (posición en `recipes`). Cualquier otra falla (conexión, tiempo agotado) sigue siendo un error general sin ubicación.

## Proveedor de IA

Claude Haiku 5.5 (`claude-haiku-5-5`) con el SDK oficial `@anthropic-ai/sdk`. El modelo está fijo en `infrastructure/ai/AnthropicMenuImageReader.ts`: la key es exclusiva del escáner de menús y no se usa con otro modelo ni para otra cosa. Se pide la respuesta en JSON con structured outputs (`output_config.format`), esfuerzo `low` (transcribir no necesita razonar), se vuelve a validar con Zod y se limpia en `domain/MenuDraft.ts` (mayúsculas, precios, tamaños separados en productos, duplicados).

```env
MENU_SCAN_ANTHROPIC_API_KEY=...  # key de Anthropic solo para el escáner de menús
MENU_SCAN_HOURLY_LIMIT=15        # opcional
```

La variable tiene nombre propio a propósito: con `ANTHROPIC_API_KEY` la tomarían por defecto el SDK y otras herramientas (Claude Code incluido) si alguien carga el `.env` en su terminal. Cada lectura registra en el log `[menu-import] Anthropic usage` con los tokens usados; los errores del proveedor se registran como `[menu-import] Anthropic request failed` (con `requestId`) y nunca llegan al cliente. Para cambiar de proveedor basta otra implementación del puerto `MenuImageReader`.
