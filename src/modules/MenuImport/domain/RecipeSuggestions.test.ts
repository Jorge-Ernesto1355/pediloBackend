import { describe, expect, it } from 'vitest';
import { suggestRecipes } from './RecipeSuggestions.js';

const product = (...ingredients: string[]) => ({ ingredients });

describe('suggestRecipes', () => {
  it('suggests a base recipe with the ingredients most products of a category share', () => {
    const recipes = suggestRecipes([
      {
        name: 'Tacos',
        products: [
          product('Carne al pastor', 'Piña', 'Cebolla', 'Cilantro'),
          product('Suadero', 'Cebolla', 'Cilantro'),
          product('Bistec', 'Cebolla', 'Cilantro'),
          product('Campechano', 'Suadero', 'Longaniza', 'Cebolla'),
          product(),
        ],
      },
    ]);

    // Cebolla está en 4 de 5; con cilantro siguen 3 (el mínimo): ambos entran.
    expect(recipes).toEqual([
      {
        name: 'Base de Tacos',
        existingTemplateId: null,
        ingredients: ['Cebolla', 'Cilantro'],
        products: [0, 1, 2].map((productIndex) => ({ categoryIndex: 0, productIndex })),
      },
    ]);
  });

  it('does not suggest anything when the pattern is not common enough', () => {
    expect(
      suggestRecipes([
        {
          name: 'Tacos',
          products: [product('Cebolla'), product('Cebolla'), product('Piña'), product('Queso')],
        },
        // Dos productos no alcanzan el mínimo de 3, aunque sea toda la categoría.
        { name: 'Postres', products: [product('Leche'), product('Leche')] },
      ]),
    ).toEqual([]);
  });

  it('suggests an ingredient used across the menu when no category recipe covers it', () => {
    const recipes = suggestRecipes([
      {
        name: 'Tortas',
        products: [
          product('Bolillo', 'Aguacate'),
          product('Bolillo', 'Aguacate'),
          product('Bolillo'),
          product('Jamón'),
        ],
      },
      {
        name: 'Quesadillas',
        products: [
          product('Queso', 'Aguacate'),
          product('Aguacate'),
          product('Aguacate'),
          product('Tortilla'),
          product('Tortilla'),
          product('Tortilla'),
          product('Tortilla'),
        ],
      },
    ]);
    // Bolillo: 3 de 4 tortas. Aguacate: 5 productos en 2 categorías y en ninguna receta de
    // categoría. Tortilla: 4 de 7 quesadillas (mínimo 4) en una sola categoría.
    expect(
      recipes.map((recipe) => [recipe.name, recipe.ingredients, recipe.products.length]),
    ).toEqual([
      ['Base de Tortas', ['Bolillo'], 3],
      ['Base de Quesadillas', ['Tortilla'], 4],
      ['Aguacate', ['Aguacate'], 5],
    ]);
  });

  it('reuses a base recipe the business already has with the same ingredients', () => {
    const [recipe] = suggestRecipes(
      [
        {
          name: 'Tacos',
          products: [
            product('Cebolla', 'Cilantro'),
            product('Cebolla', 'Cilantro'),
            product('Cilantro', 'Cebolla'),
          ],
        },
      ],
      [{ id: 'template-1', name: 'Verdura de tacos', ingredientNames: ['cilantro', 'Cebolla'] }],
    );
    expect(recipe).toMatchObject({ name: 'Verdura de tacos', existingTemplateId: 'template-1' });
  });
});
