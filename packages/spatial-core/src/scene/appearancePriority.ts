const ASSET_APPEARANCE = "https://w3id.org/spot#AssetAppearance";
const ENTITY_APPEARANCE = "https://w3id.org/spot#EntityAppearance";
const DOCUMENT_APPEARANCE = "https://w3id.org/spot#DocumentAppearance";

/**
 * The rank of an appearance type among the appearances of one space. The
 * highest rank says where the space is: in its building before in another
 * entity, and on a document sheet only when nothing else places it.
 */
export function appearancePriority(type: string | undefined): number {
  switch (type) {
    case ASSET_APPEARANCE:
      return 3;
    case ENTITY_APPEARANCE:
      return 2;
    case DOCUMENT_APPEARANCE:
      return 0;
    default:
      return 1;
  }
}
