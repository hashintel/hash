import type { Material } from "three";

type Shader = Parameters<Material["onBeforeCompile"]>[0];

/**
 * Changes the shader of `material` after the changes it already has. Every
 * shader altered here can read `vWorldPoint`, where the point is in the scene,
 * and `vOwnPoint`, where it is on its own object, which moves along with it.
 * Both are in metres.
 */
export const alterShader = (
  material: Material,
  name: string,
  change: (shader: Shader) => void,
): void => {
  const earlier = material.onBeforeCompile.bind(material);
  const earlierKey = material.customProgramCacheKey();
  Object.assign(material, {
    customProgramCacheKey: () => `${earlierKey}|${name}`,
    onBeforeCompile: (...[shader, renderer]: Parameters<typeof earlier>) => {
      earlier(shader, renderer);
      change(shader);
      if (!shader.vertexShader.includes("vWorldPoint")) {
        Object.assign(shader, {
          vertexShader: `varying vec3 vWorldPoint, vOwnPoint;\n${shader.vertexShader.replace(
            "#include <begin_vertex>",
            `#include <begin_vertex>
            {
              vec4 placed = vec4(transformed, 1.);
              vOwnPoint = transformed;
              #ifdef USE_INSTANCING
                placed = instanceMatrix * placed;
                vOwnPoint *= vec3(length(instanceMatrix[0].xyz),
                                  length(instanceMatrix[1].xyz),
                                  length(instanceMatrix[2].xyz));
              #endif
              vWorldPoint = (modelMatrix * placed).xyz;
            }`,
          )}`,
          fragmentShader: `varying vec3 vWorldPoint, vOwnPoint;\n${shader.fragmentShader}`,
        });
      }
    },
  });
};
