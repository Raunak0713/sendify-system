import LegalLayout from "../../components/LegalLayout"

export default function ShippingPage() {
  return (
    <LegalLayout title="Shipping Policy">
      <p>
        All our products and services are delivered digitally. We do not ship physical products or merchandise. Once
        payment is confirmed, you will receive access via your account or the registered email.
      </p>
      <p>
        For digital services, delivery is typically instant. You will be able to access your purchased service
        immediately or within a few minutes after successful payment.
      </p>
      <p>
        In case you face any issues with digital delivery, such as not receiving access, broken links, or technical
        errors, please contact our support team at{" "}
        <a href="mailto:support@sendify.100xbuild.com" className="text-[#FFC700] underline">
          support@sendify.100xbuild.com
        </a>
        . We aim to respond and resolve all issues within 24-48 hours.
      </p>
      <p>
        Please note that since all products are digital, no refunds or returns apply unless there is a technical issue
        preventing delivery. For more details, refer to our Refund & Cancellation Policy.
      </p>
      <ul className="list-disc list-inside">
        <li>All products/services are digital and delivered online.</li>
        <li>No physical shipment or mailing is involved.</li>
        <li>Support contact is available for delivery issues.</li>
      </ul>
    </LegalLayout>
  )
}
