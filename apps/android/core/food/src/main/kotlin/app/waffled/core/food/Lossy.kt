package app.waffled.core.food

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.listSerialDescriptor
import kotlinx.serialization.descriptors.nullable
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonNull

/** A list where an element this build can't read is dropped instead of failing the response. */
@OptIn(ExperimentalSerializationApi::class)
class LossyListSerializer<T>(private val element: KSerializer<T>) : KSerializer<List<T>> {
    override val descriptor: SerialDescriptor = listSerialDescriptor(element.descriptor)

    override fun serialize(encoder: Encoder, value: List<T>) =
        ListSerializer(element).serialize(encoder, value)

    override fun deserialize(decoder: Decoder): List<T> {
        val input = decoder as JsonDecoder
        val array = input.decodeJsonElement() as? JsonArray ?: return emptyList()
        return array.mapNotNull { item ->
            try {
                input.json.decodeFromJsonElement(element, item)
            } catch (_: IllegalArgumentException) {
                null
            }
        }
    }
}

/** A nullable field that reads as null when this build can't make sense of it. */
@OptIn(ExperimentalSerializationApi::class)
open class LenientSerializer<T : Any>(private val inner: KSerializer<T>) : KSerializer<T?> {
    override val descriptor: SerialDescriptor = inner.descriptor.nullable

    override fun serialize(encoder: Encoder, value: T?) =
        if (value == null) encoder.encodeNull() else inner.serialize(encoder, value)

    override fun deserialize(decoder: Decoder): T? {
        val input = decoder as? JsonDecoder ?: throw SerializationException("JSON only")
        val element = input.decodeJsonElement()
        if (element is JsonNull) return null
        return try {
            input.json.decodeFromJsonElement(inner, element)
        } catch (_: IllegalArgumentException) {
            null
        }
    }
}
