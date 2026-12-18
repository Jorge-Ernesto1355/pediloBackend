import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import {
  MenuImportExtractionFailedError,
  MenuImportProviderBusyError,
} from '../../domain/errors/MenuImportErrors.js';
import type { RawMenuExtraction } from '../../domain/MenuDraft.js';
import type { MenuImage, MenuImageReader } from '../../application/ports/MenuImageReader.js';

/**
 * Lee las fotos del menú con Claude Haiku 5.5 (el modelo más barato de Anthropic, con buena lectura
 * de texto en fotos) usando el SDK oficial. La API key es exclusiva del escáner de menús: solo esta
 * clase la recibe.
 *
 * Docs: https://platform.claude.com/docs/en/build-with-claude/vision y /structured-outputs
 */

/** Fijo a propósito: la key del escáner solo se usa con este modelo. */
export const MENU_SCAN_MODEL = 'claude-haiku-5-5';

// Hasta 7 páginas por lectura: más texto que leer y que escribir.
const REQUEST_TIMEOUT_MS = 120_000;
// Margen para ingredientes y combos de cada producto en menús de hasta 7 páginas.
const MAX_OUTPUT_TOKENS = 40_000;
const RETRY_DELAY_MS = 1_500;

export const MENU_READING_INSTRUCTIONS = `You transcribe photos of printed restaurant menus (mostly from Mexico and Latin America) into structured data.

Rules:
- Transcribe only what is printed. Never invent products, descriptions or prices. Do not translate: keep the menu's language and spelling.
- Group products under the section headings printed on the menu (for example "Tacos", "Bebidas", "Postres"). A product without its own heading belongs to the nearest heading above it. If there is no heading at all, use null as the category name.
- price: only the number, without currency symbols or thousands separators ("$1,250.00" -> 1250, "45.-" -> 45). If the price is missing or unreadable, use null. Never guess a price.
- If one product has several sizes or presentations with different prices (for example "Chico $30 / Grande $45", or price columns such as "1/2 orden | Orden"), put each one in variants with its label and price, and set price to null. When prices are in columns, use the column headers as labels. Otherwise variants is an empty list.
- description: the ingredients or descriptive text printed for that product, or null.
- ingredients: the food items the product is made with, taken only from its name and description as printed. Never add ingredients that are not written (do not guess the recipe of "Tacos al pastor" if no ingredients are printed). Rules:
  - Keep only the ingredient itself, without preparation, cooking method or presentation words: "gratinado con queso manchego" -> "Queso manchego"; "envuelto en tortilla de harina" -> "Tortilla de harina"; "bañado en salsa verde" -> "Salsa verde"; "cebolla caramelizada" -> "Cebolla"; "pollo a la plancha" -> "Pollo".
  - Words like gratinado, envuelto, bañado, acompañado de, servido con, al gusto, estilo, casero, a la parrilla, frito, preparado, delicioso, recién hecho are not ingredients.
  - Keep the words that make it a different product to buy: "Queso manchego", "Tortilla de harina", "Carne de res", "Chile chipotle", "Leche de coco".
  - Generic dish types or cooking styles are not ingredients ("orden", "combo", "estilo norteño", "al pastor" as a style). The menu item itself is not an ingredient of itself (a drink called "Horchata" has no ingredient "Horchata" unless the description lists ingredients).
  - Write each ingredient singular when natural, starting with a capital letter, in the menu's language.
  - unit: how a kitchen would count it in inventory: "G" for solids sold by weight (meat, cheese, vegetables, sauces that are weighed), "ML" for liquids (milk, juice, cream, oil), "UNIT" for items counted by piece (tortillas, eggs, buns, bread rolls).
  - If the product has no ingredients written, use an empty list.
- extras: add-ons that are added to another product instead of being ordered alone. For example "Extra queso $15", "Ingrediente extra $10", "Agrega tocino +$20", or a box titled "Extras", "Adicionales", "Toppings" or "Salsas extra" listing items with prices. Put them in extras, never in categories. Rules:
  - One group per heading the extras are printed under; name is that heading ("Salsas", "Toppings"), or "Extras" when there is no heading. Extras printed loose in different places of the same menu go in one "Extras" group.
  - Option name: only the item, without "extra", "agrega", "con" or "+": "Extra queso" -> "Queso"; "Agrega tocino" -> "Tocino". Keep the menu's language and spelling.
  - price: only the number, like product prices. Use 0 when the menu says it is free ("sin costo", "gratis"). Use null if the price is missing or unreadable. Never guess.
  - appliesTo: the category names (written exactly as in categories) whose products can take these extras, when the menu says so ("Extras para tus hamburguesas") or the extras are printed inside that section. Use an empty list when the menu does not say.
  - Side dishes, drinks and desserts that can be ordered on their own are products, not extras ("Orden de papas $45" is a product).
  - If there are no extras, use an empty list.
- Combos: a combo is one product that bundles several other products for a single price. It stays in categories as a normal product with its own name, description and price, and also gets isCombo true, comboItems and comboChoices. Set isCombo true when any of these is true:
  - It is printed under a heading such as "Combos", "Paquetes", "Promociones", "Promos", "Menú del día", "Comida corrida" or "Para compartir".
  - Its name says "Combo", "Paquete", "Promo", "Kit", "Duo" or "Trio", or it is numbered like "Combo 1".
  - Its description lists other things that are sold as products on this menu, joined with "+", "y", "con", "incluye" or commas ("Hamburguesa clásica + papas + refresco", "Incluye 3 tacos y agua fresca").
  A dish that just comes with a side ("Milanesa con arroz y ensalada") is not a combo unless the side items are sold as separate products on the menu or the menu calls it a combo/paquete.
- comboItems: each item the combo includes, in order. Rules:
  - name: when the item is sold as a product on this menu, write that product's name exactly as you wrote it in categories ("papas" -> "Papas a la francesa" if that is the product). If it is not on the menu, write the item as printed.
  - quantity: how many of that item the combo includes ("3 tacos" -> 3, "2 refrescos" -> 2); 1 when no number is printed.
  - When the customer chooses one of several items ("refresco o agua", "papas a la francesa o gajo"), do not list it here: it goes in comboChoices.
  - Do not list sizes, prices, or words like "combo" as items.
  - If isCombo is false, comboItems is an empty list. A combo's ingredients is an empty list.
- comboChoices: each choice the customer makes inside the combo ("Hamburguesa + papas a la francesa o gajo + refresco" -> one choice). Rules:
  - name: a short label for what is chosen, at most 30 characters, in the menu's language ("Papas", "Bebida", "Elige tu salsa").
  - options: the items to choose from, 2 to 5, in order. Use the product's exact name from categories when it is sold on this menu ("gajo" -> "Papas gajo" if that is the product); otherwise write the option as printed.
  - At most 5 choices per combo. An item that is always included is never also an option.
  - If the combo has nothing to choose, or isCombo is false, comboChoices is an empty list.
- Ignore addresses, phone numbers, opening hours, social media, slogans and promotions that have no product and price.
- The photos can be different pages of the same menu or overlapping shots of the same page: list each product only once, in reading order.
- If the photos do not show a menu, set isMenu to false and return an empty categories list.`;

// Esquema de la respuesta (structured outputs: todo objeto lleva additionalProperties: false).
const nullableString = { anyOf: [{ type: 'string' }, { type: 'null' }] };
const nullableNumber = { anyOf: [{ type: 'number' }, { type: 'null' }] };
export const MENU_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    isMenu: { type: 'boolean' },
    categories: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: nullableString,
          products: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                description: nullableString,
                price: nullableNumber,
                variants: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: { label: nullableString, price: nullableNumber },
                    required: ['label', 'price'],
                    additionalProperties: false,
                  },
                },
                ingredients: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      unit: { type: 'string', enum: ['G', 'ML', 'UNIT'] },
                    },
                    required: ['name', 'unit'],
                    additionalProperties: false,
                  },
                },
                isCombo: { type: 'boolean' },
                comboItems: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: { name: { type: 'string' }, quantity: { type: 'integer' } },
                    required: ['name', 'quantity'],
                    additionalProperties: false,
                  },
                },
                comboChoices: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      options: { type: 'array', items: { type: 'string' } },
                    },
                    required: ['name', 'options'],
                    additionalProperties: false,
                  },
                },
              },
              required: [
                'name',
                'description',
                'price',
                'variants',
                'ingredients',
                'isCombo',
                'comboItems',
                'comboChoices',
              ],
              additionalProperties: false,
            },
          },
        },
        required: ['name', 'products'],
        additionalProperties: false,
      },
    },
    extras: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: nullableString,
          appliesTo: { type: 'array', items: { type: 'string' } },
          options: {
            type: 'array',
            items: {
              type: 'object',
              properties: { name: { type: 'string' }, price: nullableNumber },
              required: ['name', 'price'],
              additionalProperties: false,
            },
          },
        },
        required: ['name', 'appliesTo', 'options'],
        additionalProperties: false,
      },
    },
  },
  required: ['isMenu', 'categories', 'extras'],
  additionalProperties: false,
};

// La respuesta se vuelve a validar aunque el esquema la garantice: se toleran números como texto.
const numberLike = z
  .union([z.number(), z.string()])
  .nullish()
  .transform((value) => {
    if (typeof value === 'number') return value;
    if (typeof value !== 'string') return null;
    const parsed = Number(value.replace(/[^\d.]/g, ''));
    return value.trim() && Number.isFinite(parsed) ? parsed : null;
  });
const extractionSchema = z.object({
  isMenu: z.boolean().catch(true),
  categories: z
    .array(
      z.object({
        name: z.string().nullish().default(null),
        products: z
          .array(
            z.object({
              name: z.string().nullish().default(null),
              description: z.string().nullish().default(null),
              price: numberLike,
              variants: z
                .array(z.object({ label: z.string().nullish().default(null), price: numberLike }))
                .nullish()
                .default([]),
              // Si este campo viene mal, se pierden los ingredientes, no el menú.
              ingredients: z
                .array(
                  z.object({
                    name: z.string().nullish().default(null),
                    unit: z.string().nullish().default(null),
                  }),
                )
                .nullish()
                .default([])
                .catch([]),
              // Si estos campos vienen mal, se pierde el combo, no el producto.
              isCombo: z.boolean().nullish().default(false).catch(false),
              comboItems: z
                .array(z.object({ name: z.string().nullish().default(null), quantity: numberLike }))
                .nullish()
                .default([])
                .catch([]),
              comboChoices: z
                .array(
                  z.object({
                    name: z.string().nullish().default(null),
                    options: z.array(z.string().nullish().default(null)).nullish().default([]),
                  }),
                )
                .nullish()
                .default([])
                .catch([]),
            }),
          )
          .nullish()
          .default([]),
      }),
    )
    .nullish()
    .default([]),
  // Si este campo viene mal, se pierden los extras, no el menú.
  extras: z
    .array(
      z.object({
        name: z.string().nullish().default(null),
        appliesTo: z.array(z.string().nullish()).nullish().default([]),
        options: z
          .array(z.object({ name: z.string().nullish().default(null), price: numberLike }))
          .nullish()
          .default([]),
      }),
    )
    .nullish()
    .default([])
    .catch([]),
});

/** Lo único que esta clase usa del cliente; permite probarla sin red. */
export type MessagesClient = { messages: Pick<Anthropic['messages'], 'create'> };

export class AnthropicMenuImageReader implements MenuImageReader {
  private readonly client: MessagesClient | null;

  constructor(
    apiKey: string | undefined,
    private readonly model: string,
    client?: MessagesClient,
  ) {
    // Reintentos propios (ver `send`): el SDK también reintentaría los timeouts y la espera se
    // duplicaría más allá de lo que aguarda el panel.
    this.client =
      client ??
      (apiKey ? new Anthropic({ apiKey, timeout: REQUEST_TIMEOUT_MS, maxRetries: 0 }) : null);
  }

  get isConfigured(): boolean {
    return this.client !== null;
  }

  async read(images: MenuImage[]): Promise<RawMenuExtraction> {
    const content: Anthropic.ContentBlockParam[] = images.flatMap((image, index) => [
      ...(images.length > 1 ? [{ type: 'text' as const, text: `Photo ${index + 1}:` }] : []),
      {
        type: 'image' as const,
        source: {
          type: 'base64' as const,
          media_type: image.mimeType,
          data: image.data.toString('base64'),
        },
      },
    ]);
    content.push({
      type: 'text',
      text: `Transcribe the menu in ${images.length === 1 ? 'this photo' : `these ${images.length} photos`}.`,
    });

    const message = await this.send({
      model: this.model,
      max_tokens: MAX_OUTPUT_TOKENS,
      system: MENU_READING_INSTRUCTIONS,
      messages: [{ role: 'user', content }],
      // Transcribir no necesita razonar mucho: esfuerzo bajo = menos tokens y respuesta más rápida.
      thinking: { type: 'adaptive' },
      output_config: {
        effort: 'low',
        format: { type: 'json_schema', schema: MENU_RESPONSE_SCHEMA },
      },
    });
    logUsage(this.model, message.usage);

    if (message.stop_reason === 'refusal')
      throw new MenuImportExtractionFailedError('The photos could not be processed');
    if (message.stop_reason === 'max_tokens')
      throw new MenuImportExtractionFailedError(
        'The menu is too long to read at once; scan fewer pages',
      );

    const text = message.content
      .filter((block): block is Anthropic.TextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('');
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new MenuImportExtractionFailedError('The menu reading came back incomplete');
    }
    const parsed = extractionSchema.safeParse(json);
    if (!parsed.success)
      throw new MenuImportExtractionFailedError(
        'The menu reading came back in an unexpected format',
      );
    return parsed.data;
  }

  private async send(
    params: Anthropic.MessageCreateParamsNonStreaming,
  ): Promise<Anthropic.Message> {
    if (!this.client) throw new MenuImportExtractionFailedError();
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.client.messages.create(params);
      } catch (error) {
        if (error instanceof Anthropic.APIConnectionTimeoutError)
          throw new MenuImportExtractionFailedError('Reading the menu took too long');
        if (error instanceof Anthropic.APIConnectionError)
          throw new MenuImportExtractionFailedError('Could not reach the menu reader');
        if (!(error instanceof Anthropic.APIError)) throw error;

        // 500/529 (sobrecarga): un reintento corto; suele bastar.
        const status = error.status ?? 0;
        if (status >= 500 && attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
          continue;
        }
        // Nunca se reenvía al cliente el detalle del proveedor: solo se registra en el servidor.
        console.error('[menu-import] Anthropic request failed', {
          status,
          requestId: error.requestID ?? null,
          message: error.apiMessage ?? error.message,
        });
        if (status === 429 || status >= 500) throw new MenuImportProviderBusyError();
        throw new MenuImportExtractionFailedError();
      }
    }
  }
}

function logUsage(model: string, usage: Anthropic.Usage | undefined): void {
  console.info('[menu-import] Anthropic usage', {
    model,
    inputTokens: usage?.input_tokens ?? null,
    outputTokens: usage?.output_tokens ?? null,
  });
}
