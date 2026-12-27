import { CreateGuestAddressDto } from '../../orders/dto/create-address.dto';

/** Mêmes règles qu'à la commande : seuls le prénom et le téléphone comptent. */
export class CreateAddressDto extends CreateGuestAddressDto {}
