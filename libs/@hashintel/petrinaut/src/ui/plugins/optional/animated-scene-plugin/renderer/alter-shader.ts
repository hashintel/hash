import type { Material } from "three";

type Shader = Parameters<Material["onBeforeCompile"]>[0];

/**
 * Changes the shader of `material` after the changes it already has. Every
 * shader altered here can read `vWorldPoint`, where the point is in the scene,
 * and `vOwnPoint`, where it is on its own object, which moves along with it.
 * Both are in metres. On a unit box, `vBoxUp` goes from 0 at its foot to 1 at
 * its top, however it is turned, and `vBoxAlong` is its longer level direction.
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
          vertexShader: `varying vec3 vWorldPoint, vOwnPoint, vBoxAlong;\nvarying float vBoxUp;\n${shader.vertexShader.replace(
            "#include <begin_vertex>",
            `#include <begin_vertex>
            {
              vec4 placed = vec4(transformed, 1.);
              vOwnPoint = transformed;
              mat4 place = modelMatrix;
              #ifdef USE_INSTANCING
                placed = instanceMatrix * placed;
                vOwnPoint *= vec3(length(instanceMatrix[0].xyz),
                                  length(instanceMatrix[1].xyz),
                                  length(instanceMatrix[2].xyz));
                place = modelMatrix * instanceMatrix;
              #endif
              vWorldPoint = (modelMatrix * placed).xyz;
              float tall = abs(place[0].y) + abs(place[1].y) + abs(place[2].y);
              vBoxUp = (vWorldPoint.y - place[3].y) / max(tall, 1e-6) + .5;
              vec2 one = place[0].xz, other = place[1].xz, third = place[2].xz;
              vec2 along = dot(one, one) > dot(other, other) ? one : other;
              along = dot(along, along) > dot(third, third) ? along : third;
              along /= max(length(along), 1e-6);
              vBoxAlong = vec3(along.x, 0., along.y);
            }`,
          )}`,
          fragmentShader: `varying vec3 vWorldPoint, vOwnPoint, vBoxAlong;\nvarying float vBoxUp;\n${shader.fragmentShader}`,
        });
      }
    },
  });
};
